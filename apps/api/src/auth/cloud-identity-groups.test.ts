import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCloudIdentityGroups } from './cloud-identity-groups.js';
import { GroupsUnavailable } from './directory.js';

const roleGroups = {
  Employee: 'agent-users-dev@corp.test',
  Reviewer: 'agent-reviewers-dev@corp.test',
  Admin: 'agent-admins-dev@corp.test',
};
const start = Date.parse('2026-12-01T00:00:00.000Z');

type Kind = 'USER' | 'GROUP' | 'SERVICE_ACCOUNT';
type Directory = Record<string, readonly (readonly [string, Kind])[]>;

const href = (input: Parameters<typeof fetch>[0]) =>
  input instanceof Request ? input.url : input.toString();

/** Answers `groups:lookup` and `memberships.list` from `directory`, one page per group. */
function cloudIdentity(directory: Directory) {
  return vi.fn<typeof fetch>((input) => {
    const url = new URL(href(input));
    if (url.pathname === '/v1/groups:lookup') {
      const email = url.searchParams.get('groupKey.id') ?? '';
      return Promise.resolve(
        email in directory
          ? Response.json({ name: `groups/${encodeURIComponent(email)}` })
          : new Response('{}', { status: 404 }),
      );
    }
    const group = decodeURIComponent(/^\/v1\/groups\/([^/]+)\/memberships$/.exec(url.pathname)![1]);
    return Promise.resolve(
      Response.json({
        // eslint-disable-next-line security/detect-object-injection -- test fixture lookup
        memberships: directory[group].map(([id, type]) => ({ preferredMemberKey: { id }, type })),
      }),
    );
  });
}

const devDirectory: Directory = {
  'agent-users-dev@corp.test': [
    ['alice@corp.test', 'USER'],
    ['agent-reviewers-dev@corp.test', 'GROUP'],
    ['robot@corp.iam.gserviceaccount.com', 'SERVICE_ACCOUNT'],
  ],
  'agent-reviewers-dev@corp.test': [
    ['bob@corp.test', 'USER'],
    ['reviewers-tokyo@corp.test', 'GROUP'],
  ],
  'reviewers-tokyo@corp.test': [
    ['carol@corp.test', 'USER'],
    ['agent-reviewers-dev@corp.test', 'GROUP'],
  ],
  'agent-admins-dev@corp.test': [['dave@corp.test', 'USER']],
};

describe('createCloudIdentityGroups', () => {
  let clock = start;
  beforeEach(() => {
    clock = start;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function reader(load: typeof fetch) {
    return createCloudIdentityGroups({
      roleGroups,
      accessToken: () => Promise.resolve('sa-token'),
      fetch: load,
      now: () => clock,
    });
  }

  it('gives a direct member of agent-users the Employee role', async () => {
    const membership = await reader(cloudIdentity(devDirectory))('alice@corp.test');
    expect(membership).toEqual({
      groups: [roleGroups.Employee],
      roles: ['Employee'],
      observedAt: new Date(start).toISOString(),
    });
  });

  it('gives a non-member, a caller with no principal row and a service account no roles', async () => {
    const read = reader(cloudIdentity(devDirectory));
    await expect(read('mallory@corp.test')).resolves.toMatchObject({ groups: [], roles: [] });
    await expect(read(undefined)).resolves.toMatchObject({ groups: [], roles: [] });
    await expect(read('robot@corp.iam.gserviceaccount.com')).resolves.toMatchObject({ roles: [] });
  });

  it('expands nested groups, including a cycle, and matches emails without case', async () => {
    const read = reader(cloudIdentity(devDirectory));
    await expect(read('Carol@Corp.Test')).resolves.toMatchObject({
      roles: ['Employee', 'Reviewer'],
    });
    await expect(read('bob@corp.test')).resolves.toMatchObject({
      roles: ['Employee', 'Reviewer'],
    });
    await expect(read('dave@corp.test')).resolves.toMatchObject({ roles: ['Admin'] });
  });

  it('calls only groups.lookup and memberships.list, with its own token', async () => {
    const load = cloudIdentity(devDirectory);
    await reader(load)('alice@corp.test');
    const paths = load.mock.calls.map(([input]) => new URL(href(input)).pathname);
    expect(
      paths.every((path) => path === '/v1/groups:lookup' || path.endsWith('/memberships')),
    ).toBe(true);
    for (const [, init] of load.mock.calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sa-token');
    }
    const lists = load.mock.calls
      .map(([input]) => new URL(href(input)))
      .filter((url) => url.pathname.endsWith('/memberships'));
    expect(lists.every((url) => url.searchParams.get('view') === 'FULL')).toBe(true);
  });

  it('follows memberships pages', async () => {
    const load = vi.fn<typeof fetch>((input) => {
      const url = new URL(href(input));
      if (url.pathname === '/v1/groups:lookup')
        return Promise.resolve(Response.json({ name: 'groups/g' }));
      const second = url.searchParams.get('pageToken') === 'p2';
      return Promise.resolve(
        Response.json({
          memberships: [
            {
              preferredMemberKey: { id: second ? 'zoe@corp.test' : 'yan@corp.test' },
              type: 'USER',
            },
          ],
          ...(second ? {} : { nextPageToken: 'p2' }),
        }),
      );
    });
    await expect(reader(load)('zoe@corp.test')).resolves.toMatchObject({
      roles: ['Employee', 'Reviewer', 'Admin'],
    });
  });

  it('serves the snapshot for 60 s without another call and refreshes behind it after 30 s', async () => {
    const load = cloudIdentity(devDirectory);
    const read = reader(load);
    await read('alice@corp.test');
    const calls = load.mock.calls.length;
    clock = start + 30_000;
    await read('alice@corp.test');
    expect(load).toHaveBeenCalledTimes(calls);
    clock = start + 30_001;
    await expect(read('alice@corp.test')).resolves.toMatchObject({
      observedAt: new Date(start).toISOString(),
    });
    await vi.waitFor(() => expect(load.mock.calls.length).toBe(calls * 2));
  });

  it('waits one refresh timeout after a failed background refresh before trying again', async () => {
    let up = true;
    const healthy = cloudIdentity(devDirectory);
    const load = vi.fn<typeof fetch>((input, init) =>
      up ? healthy(input, init) : Promise.resolve(new Response('{}', { status: 503 })),
    );
    const read = reader(load);
    await read('alice@corp.test');
    up = false;
    clock = start + 31_000;
    await read('alice@corp.test');
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(1));
    const calls = load.mock.calls.length;
    clock = start + 35_000;
    await expect(read('alice@corp.test')).resolves.toMatchObject({ roles: ['Employee'] });
    expect(load).toHaveBeenCalledTimes(calls);
    clock = start + 36_000;
    await read('alice@corp.test');
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(2));
  });

  it('shares one in-flight refresh between concurrent readers', async () => {
    const load = cloudIdentity(devDirectory);
    const read = reader(load);
    const answers = await Promise.all([
      read('alice@corp.test'),
      read('bob@corp.test'),
      read('dave@corp.test'),
    ]);
    expect(answers.map((answer) => answer.roles)).toEqual([
      ['Employee'],
      ['Employee', 'Reviewer'],
      ['Admin'],
    ]);
    const lookups = load.mock.calls.filter(
      ([input]) => new URL(href(input)).pathname === '/v1/groups:lookup',
    );
    expect(lookups).toHaveLength(4);
  });

  it('refreshes on the spot at 61 s and serves the new answer', async () => {
    const directory = { ...devDirectory };
    const read = reader(cloudIdentity(directory));
    await expect(read('alice@corp.test')).resolves.toMatchObject({ roles: ['Employee'] });
    directory['agent-users-dev@corp.test'] = [];
    clock = start + 61_000;
    await expect(read('alice@corp.test')).resolves.toMatchObject({
      roles: [],
      observedAt: new Date(start + 61_000).toISOString(),
    });
  });

  it('fails closed at 61 s when the refresh fails, with a retry hint, and logs the failure', async () => {
    let up = true;
    const healthy = cloudIdentity(devDirectory);
    const load = vi.fn<typeof fetch>((input, init) =>
      up ? healthy(input, init) : Promise.resolve(new Response('{}', { status: 503 })),
    );
    const read = reader(load);
    await read('alice@corp.test');
    up = false;
    clock = start + 61_000;
    const error: unknown = await read('alice@corp.test').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GroupsUnavailable);
    expect((error as GroupsUnavailable).retryAfterSeconds).toBe(6);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('"event":"groups_refresh_failed"'),
    );
  });

  it('never caches a failed refresh: the next reader tries again', async () => {
    let up = false;
    const healthy = cloudIdentity(devDirectory);
    const load = vi.fn<typeof fetch>((input, init) =>
      up ? healthy(input, init) : Promise.reject(new Error('ECONNRESET')),
    );
    const read = reader(load);
    await expect(read('alice@corp.test')).rejects.toBeInstanceOf(GroupsUnavailable);
    up = true;
    await expect(read('alice@corp.test')).resolves.toMatchObject({ roles: ['Employee'] });
  });

  it('skips a nested group it may not read, logging it, and keeps every other role', async () => {
    const read = reader(
      cloudIdentity({
        ...devDirectory,
        'agent-users-dev@corp.test': [
          ...devDirectory['agent-users-dev@corp.test'],
          ['partners@other.test', 'GROUP'],
        ],
      }),
    );
    await expect(read('alice@corp.test')).resolves.toMatchObject({ roles: ['Employee'] });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('"event":"groups_nested_unreadable"'),
    );
  });

  it.each([
    ['a lookup that finds no group', { 'agent-users-dev@corp.test': [] } satisfies Directory],
    ['a malformed memberships page', 'malformed' as const],
  ])('fails closed on %s', async (_name, directory) => {
    const load =
      directory === 'malformed'
        ? vi.fn<typeof fetch>((input) =>
            Promise.resolve(
              new URL(href(input)).pathname === '/v1/groups:lookup'
                ? Response.json({ name: 'groups/g' })
                : Response.json({ memberships: 'everyone' }),
            ),
          )
        : cloudIdentity(directory);
    await expect(reader(load)('alice@corp.test')).rejects.toBeInstanceOf(GroupsUnavailable);
  });

  it('fails closed when the refresh does not finish within its timeout', async () => {
    vi.useFakeTimers({ now: start });
    const load = vi.fn<typeof fetch>(() => new Promise(() => undefined));
    const result = reader(load)('alice@corp.test').catch((reason: unknown) => reason);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toBeInstanceOf(GroupsUnavailable);
  });

  it('fails closed when no access token can be minted', async () => {
    const read = createCloudIdentityGroups({
      roleGroups,
      accessToken: () => Promise.reject(new Error('metadata')),
      fetch: cloudIdentity(devDirectory),
      now: () => clock,
    });
    await expect(read('alice@corp.test')).rejects.toBeInstanceOf(GroupsUnavailable);
  });
});
