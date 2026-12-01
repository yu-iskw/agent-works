import * as z from 'zod';

import {
  appRoles,
  GroupsUnavailable,
  maxSnapshotAgeMs,
  retryAfterSeconds,
  rolesFrom,
} from './directory.js';
import { googleAccessToken } from './google-access-token.js';

import type { Membership, RoleGroups } from './directory.js';

const apiBase = 'https://cloudidentity.googleapis.com/v1/';
const readonlyScope = 'https://www.googleapis.com/auth/cloud-identity.groups.readonly';
/** A snapshot older than this is still served, but a refresh starts behind it. */
const refreshAheadMs = 30_000;
const refreshTimeoutMs = 5_000;

/** Group addresses held by each member email (lowercase), counted from `startedAt`. */
type Snapshot = {
  readonly startedAt: number;
  readonly groupsByEmail: ReadonlyMap<string, readonly string[]>;
};

type Member = { readonly email: string; readonly isGroup: boolean };

const lookupSchema = z.object({ name: z.string().regex(/^groups\/[^/]+$/) });
const membershipsSchema = z.object({
  memberships: z
    .array(
      z.object({
        preferredMemberKey: z.object({ id: z.string().min(1) }),
        type: z.string().optional(),
      }),
    )
    .optional(),
  nextPageToken: z.string().optional(),
});

type CloudIdentityGroupsOptions = {
  readonly roleGroups: RoleGroups;
  readonly accessToken?: () => Promise<string>;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
};

/**
 * Reads the environment's three role groups with `groups.memberships.list`, expanding nested
 * groups here, and keeps one snapshot for every user. Concurrent readers share one refresh. A
 * failed refresh is never cached, and a snapshot older than 60 s is never used.
 */
export function createCloudIdentityGroups(
  options: CloudIdentityGroupsOptions,
): (email: string | undefined) => Promise<Membership> {
  const clock = options.now ?? Date.now;
  const load = options.fetch ?? fetch;
  const accessToken = options.accessToken ?? googleAccessToken(readonlyScope);
  let current: Snapshot | undefined;
  let inflight: Promise<Snapshot> | undefined;
  let failedAt = -Infinity;

  function refresh(): Promise<Snapshot> {
    inflight ??= readSnapshot(options.roleGroups, load, accessToken, clock())
      .then((next) => (current = next))
      .catch((error: unknown) => {
        failedAt = clock();
        console.error(
          JSON.stringify({
            level: 'error',
            component: 'directory',
            event: 'groups_refresh_failed',
            error: error instanceof Error ? error.name : 'unknown',
          }),
        );
        throw error;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  }

  async function usable(): Promise<Snapshot> {
    const ageMs = current === undefined ? Infinity : clock() - current.startedAt;
    if (current !== undefined && ageMs <= maxSnapshotAgeMs) {
      // After a failure, wait one refresh timeout before trying again behind a usable snapshot.
      if (ageMs > refreshAheadMs && clock() - failedAt >= refreshTimeoutMs)
        refresh().catch(() => undefined);
      return current;
    }
    try {
      return await refresh();
    } catch (error) {
      throw new GroupsUnavailable(retryAfterSeconds(refreshTimeoutMs), { cause: error });
    }
  }

  return async (email) => {
    const snapshot = await usable();
    const groups =
      email === undefined ? [] : (snapshot.groupsByEmail.get(email.toLowerCase()) ?? []);
    return {
      groups,
      roles: rolesFrom(groups, options.roleGroups),
      observedAt: new Date(snapshot.startedAt).toISOString(),
    };
  };
}

async function readSnapshot(
  roleGroups: RoleGroups,
  load: typeof fetch,
  accessToken: () => Promise<string>,
  startedAt: number,
): Promise<Snapshot> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error('groups refresh timed out')),
    refreshTimeoutMs,
  );
  try {
    return await bounded(
      expandRoleGroups(roleGroups, load, accessToken, controller.signal, startedAt),
      controller.signal,
    );
  } finally {
    clearTimeout(timer);
    // Stop any listing still running for a refresh that already failed.
    controller.abort();
  }
}

async function expandRoleGroups(
  roleGroups: RoleGroups,
  load: typeof fetch,
  accessToken: () => Promise<string>,
  signal: AbortSignal,
  startedAt: number,
): Promise<Snapshot> {
  const token = await accessToken();
  const listed = new Map<string, Promise<readonly Member[]>>();
  const membersOf = (group: string) => {
    const key = group.toLowerCase();
    let members = listed.get(key);
    if (members === undefined) {
      members = listMembers(group, { load, token, signal });
      listed.set(key, members);
    }
    return members;
  };
  // eslint-disable-next-line security/detect-object-injection -- role is one of the constant appRoles
  const groups = appRoles.map((role) => roleGroups[role]);
  // `membersOf` shares each group's listing, so the three expansions run side by side.
  const members = await Promise.all(groups.map((group) => usersIn(group, membersOf)));
  const groupsByEmail = new Map<string, string[]>();
  groups.forEach((group, index) => {
    // eslint-disable-next-line security/detect-object-injection -- index of the array being walked
    for (const email of members[index]) {
      groupsByEmail.set(email, [...(groupsByEmail.get(email) ?? []), group]);
    }
  });
  return { startedAt, groupsByEmail };
}

/**
 * Every user email inside `group`, following nested groups once each. A nested group that aw-api
 * may not read (403, or 404 for another domain's group) grants nothing; any other failure, and any
 * failure on `group` itself, fails the whole refresh.
 */
async function usersIn(
  group: string,
  membersOf: (group: string) => Promise<readonly Member[]>,
): Promise<ReadonlySet<string>> {
  const users = new Set<string>();
  const seen = new Set<string>();
  let pending = [group];
  while (pending.length > 0) {
    const next = pending.filter((name) => !seen.has(name.toLowerCase()));
    for (const name of next) seen.add(name.toLowerCase());
    const levels = await Promise.all(
      next.map((name) => (name === group ? membersOf(name) : nestedMembers(name, membersOf))),
    );
    pending = [];
    for (const member of levels.flat()) {
      if (member.isGroup) pending.push(member.email);
      else users.add(member.email.toLowerCase());
    }
  }
  return users;
}

async function nestedMembers(
  group: string,
  membersOf: (group: string) => Promise<readonly Member[]>,
): Promise<readonly Member[]> {
  try {
    return await membersOf(group);
  } catch (error) {
    if (!(error instanceof CloudIdentityStatus) || ![403, 404].includes(error.status)) throw error;
    console.error(
      JSON.stringify({
        level: 'warn',
        component: 'directory',
        event: 'groups_nested_unreadable',
        status: error.status,
      }),
    );
    return [];
  }
}

class CloudIdentityStatus extends Error {
  constructor(readonly status: number) {
    super(`cloud identity status ${status}`);
    this.name = 'CloudIdentityStatus';
  }
}

type Call = { readonly load: typeof fetch; readonly token: string; readonly signal: AbortSignal };

async function listMembers(group: string, call: Call): Promise<readonly Member[]> {
  const lookup = lookupSchema.parse(
    await getJson(`groups:lookup?groupKey.id=${encodeURIComponent(group)}`, call),
  );
  const members: Member[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ view: 'FULL', pageSize: '500' });
    if (pageToken !== undefined) query.set('pageToken', pageToken);
    const page = membershipsSchema.parse(
      await getJson(`${lookup.name}/memberships?${query.toString()}`, call),
    );
    for (const membership of page.memberships ?? []) {
      // Only users and nested groups grant roles; service accounts and other kinds are skipped.
      if (membership.type !== 'USER' && membership.type !== 'GROUP') continue;
      members.push({
        email: membership.preferredMemberKey.id,
        isGroup: membership.type === 'GROUP',
      });
    }
    pageToken = page.nextPageToken || undefined;
  } while (pageToken !== undefined);
  return members;
}

async function getJson(path: string, call: Call): Promise<unknown> {
  // Concatenated, not resolved: `groups:lookup` would parse as a URL scheme.
  const response = await call.load(new URL(`${apiBase}${path}`), {
    headers: { authorization: `Bearer ${call.token}` },
    redirect: 'error',
    signal: call.signal,
  });
  if (!response.ok) throw new CloudIdentityStatus(response.status);
  return response.json();
}

/** Settles with `work`, or rejects as soon as `signal` aborts. */
function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    work.then(resolve, reject);
  });
}
