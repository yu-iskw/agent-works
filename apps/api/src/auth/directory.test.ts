import { listen } from '@agent-works/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  GroupsUnavailable,
  createHttpGroupReader,
  groupsSnapshotStale,
  localRoleGroups,
  readInBackground,
  rolesAt,
} from './directory.js';

import type { AppRole, RoleGroups } from './directory.js';

const users = 'agent-users@company.example';
const reviewers = 'agent-reviewers@company.example';
const admins = 'agent-admins@company.example';
const observedAt = '2026-01-01T00:00:00.000Z';
const observedMs = Date.parse(observedAt);
const sixtySecondsMs = 60_000;

type Handler = Parameters<typeof listen>[0];

describe('createHttpGroupReader', () => {
  const closers: (() => Promise<void>)[] = [];

  afterEach(async () => {
    const open = closers.splice(0);
    for (const close of open) await close();
  });

  async function serve(handler: Handler): Promise<string> {
    const server = await listen(handler, 0);
    closers.push(server.close);
    return server.url;
  }

  function reply(body: unknown, status = 200, headers?: Record<string, string>): Handler {
    return () => ({ status, body, headers });
  }

  async function rolesFor(
    sub: string,
    body: unknown,
    nowMs: number,
    status = 200,
    roleGroups: RoleGroups = localRoleGroups,
  ): Promise<readonly AppRole[]> {
    const baseUrl = await serve(reply(body, status));
    const snapshot = await createHttpGroupReader({ baseUrl, roleGroups, now: () => nowMs })(sub);
    return rolesAt(snapshot, nowMs);
  }

  it('maps the agent-users group to Employee when the snapshot is fresh', async () => {
    const body = { sub: 'bob', groups: [users], observedAt };
    await expect(rolesFor('bob', body, observedMs)).resolves.toEqual(['Employee']);
  });

  it('maps each role group and ignores order, duplicates, and unknown groups', async () => {
    const body = {
      sub: 'alice',
      groups: [admins, 'other@company.example', users, admins, reviewers],
      observedAt,
    };
    await expect(rolesFor('alice', body, observedMs)).resolves.toEqual([
      'Employee',
      'Reviewer',
      'Admin',
    ]);
  });

  it('reads the role groups of its own environment, not the local defaults', async () => {
    const dev = {
      Employee: 'agent-users-dev@corp.test',
      Reviewer: 'agent-reviewers-dev@corp.test',
      Admin: 'agent-admins-dev@corp.test',
    };
    const body = { sub: 'bob', groups: [users, dev.Reviewer], observedAt };
    await expect(rolesFor('bob', body, observedMs, 200, dev)).resolves.toEqual(['Reviewer']);
  });

  it('does not infer lower roles from the admin group', async () => {
    const body = { sub: 'alice', groups: [admins], observedAt };
    await expect(rolesFor('alice', body, observedMs)).resolves.toEqual(['Admin']);
  });

  it('matches group addresses exactly', async () => {
    const body = { sub: 'bob', groups: [users.toUpperCase()], observedAt };
    await expect(rolesFor('bob', body, observedMs)).resolves.toEqual([]);
  });

  it('gives an unknown subject no roles', async () => {
    await expect(rolesFor('bob', { error: 'not found' }, observedMs, 404)).resolves.toEqual([]);
  });

  it('accepts a snapshot exactly 60 seconds old', async () => {
    const body = { sub: 'bob', groups: [users], observedAt };
    await expect(rolesFor('bob', body, observedMs + sixtySecondsMs)).resolves.toEqual(['Employee']);
  });

  it('rejects a snapshot one millisecond past 60 seconds as unavailable', async () => {
    const body = { sub: 'bob', groups: [users], observedAt };
    await expect(rolesFor('bob', body, observedMs + sixtySecondsMs + 1)).rejects.toBeInstanceOf(
      GroupsUnavailable,
    );
  });

  it('accepts a snapshot stamped 30 seconds ahead of the local clock', async () => {
    const body = { sub: 'bob', groups: [users], observedAt };
    await expect(rolesFor('bob', body, observedMs - 30_000)).resolves.toEqual(['Employee']);
  });

  it('rejects a snapshot stamped more than 30 seconds ahead of the local clock', async () => {
    const body = { sub: 'bob', groups: [users], observedAt };
    await expect(rolesFor('bob', body, observedMs - 30_001)).rejects.toBeInstanceOf(
      GroupsUnavailable,
    );
  });

  it.each([
    ['directory error', 500, { error: 'boom' }],
    ['not an object', 200, 'ok'],
    ['groups is not a list', 200, { sub: 'bob', groups: users, observedAt }],
    ['a group is not a string', 200, { sub: 'bob', groups: [1], observedAt }],
    ['observedAt is not a date', 200, { sub: 'bob', groups: [users], observedAt: 'yesterday' }],
    [
      'observedAt carries an offset',
      200,
      { sub: 'bob', groups: [users], observedAt: '2026-01-01T09:00:00.000+09:00' },
    ],
    ['observedAt is missing', 200, { sub: 'bob', groups: [users] }],
    ['the snapshot belongs to another subject', 200, { sub: 'alice', groups: [users], observedAt }],
  ])('is unavailable, with a retry hint, when %s', async (_name, status, body) => {
    const error: unknown = await rolesFor('bob', body, observedMs, status).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(GroupsUnavailable);
    expect((error as GroupsUnavailable).retryAfterSeconds).toBe(3);
  });

  it('is unavailable when the directory is unreachable', async () => {
    const server = await listen(reply({ sub: 'bob', groups: [users], observedAt }), 0);
    await server.close();
    const read = createHttpGroupReader({ baseUrl: server.url, roleGroups: localRoleGroups });
    await expect(read('bob')).rejects.toBeInstanceOf(GroupsUnavailable);
  });

  it('is unavailable when the directory does not answer in time', async () => {
    const baseUrl = await serve(() => new Promise(() => undefined));
    const read = createHttpGroupReader({ baseUrl, roleGroups: localRoleGroups });
    await expect(read('bob')).rejects.toBeInstanceOf(GroupsUnavailable);
  });

  it('is unavailable when the directory redirects', async () => {
    const target = await serve(reply({ sub: 'bob', groups: [users], observedAt }));
    const baseUrl = await serve(reply('', 302, { location: `${target}/snapshots/bob` }));
    const read = createHttpGroupReader({ baseUrl, roleGroups: localRoleGroups });
    await expect(read('bob')).rejects.toBeInstanceOf(GroupsUnavailable);
  });

  it('rejects a base URL that is not a URL when it is created', () => {
    expect(() =>
      createHttpGroupReader({ baseUrl: 'directory', roleGroups: localRoleGroups }),
    ).toThrow(TypeError);
  });

  it('asks for the subject as one encoded path segment', async () => {
    const seen: string[] = [];
    const baseUrl = await serve((request) => {
      seen.push(request.url.pathname);
      return { status: 404, body: {} };
    });
    await createHttpGroupReader({ baseUrl, roleGroups: localRoleGroups })('../revocations');
    expect(seen).toEqual(['/snapshots/..%2Frevocations']);
  });
});

describe('readInBackground', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the first answer without waiting', async () => {
    await expect(readInBackground(() => Promise.resolve('roles'))).resolves.toBe('roles');
  });

  it('retries a stale snapshot over about a minute, then reports groups_snapshot_stale', async () => {
    vi.useFakeTimers();
    const read = vi.fn(() => Promise.reject(new GroupsUnavailable(6)));
    const result = readInBackground(read);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(groupsSnapshotStale);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('stops retrying as soon as the directory answers', async () => {
    vi.useFakeTimers();
    const read = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new GroupsUnavailable(6))
      .mockResolvedValueOnce('roles');
    const result = readInBackground(read);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(result).resolves.toBe('roles');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('stops waiting and retrying as soon as its job is aborted', async () => {
    vi.useFakeTimers();
    const read = vi.fn(() => Promise.reject(new GroupsUnavailable(6)));
    const job = new AbortController();
    const result = readInBackground(read, { signal: job.signal }).catch(
      (reason: unknown) => reason,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    job.abort(new Error('delivery deadline'));
    await expect(result).resolves.toMatchObject({ message: 'delivery deadline' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('does not pause when its job was aborted while a read was running', async () => {
    vi.useFakeTimers();
    const job = new AbortController();
    const read = vi.fn(() => {
      job.abort(new Error('cancelled mid-read'));
      return Promise.reject(new GroupsUnavailable(6));
    });
    const result = readInBackground(read, { signal: job.signal }).catch(
      (reason: unknown) => reason,
    );
    await vi.advanceTimersByTimeAsync(0);
    await expect(result).resolves.toMatchObject({ message: 'cancelled mid-read' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('runs no attempt when its job was already aborted', async () => {
    const read = vi.fn(() => Promise.resolve('roles'));
    const signal = AbortSignal.abort(new Error('cancelled'));
    await expect(readInBackground(read, { signal })).rejects.toThrow('cancelled');
    expect(read).not.toHaveBeenCalled();
  });

  it('never retries an error that is not a groups outage', async () => {
    const read = vi.fn(() => Promise.reject(new Error('bug')));
    await expect(readInBackground(read)).rejects.toThrow('bug');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
