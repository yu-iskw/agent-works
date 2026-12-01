import * as z from 'zod';

export const appRoles = ['Employee', 'Reviewer', 'Admin'] as const;

export type AppRole = (typeof appRoles)[number];

/** The group address that grants each role in one environment. */
export type RoleGroups = Readonly<Record<AppRole, string>>;

/** The fake directory's groups, used by the local stack and CI. */
export const localRoleGroups: RoleGroups = {
  Employee: 'agent-users@company.example',
  Reviewer: 'agent-reviewers@company.example',
  Admin: 'agent-admins@company.example',
};

/** What the directory said about one user, as of `observedAt` (the start of the read). */
export type Membership = {
  readonly groups: readonly string[];
  readonly roles: readonly AppRole[];
  readonly observedAt: string;
};

type DirectorySnapshot = Membership & { readonly sub: string };

/** Reads one user's groups. Rejects with `GroupsUnavailable` when no fresh answer exists. */
export type GroupReader = (sub: string) => Promise<DirectorySnapshot>;

export const maxSnapshotAgeMs = 60_000;
const futureSkewMs = 30_000;
const httpTimeoutMs = 2_000;
const retryMarginMs = 1_000;

// Plain fields, not parameter properties: e2e loads this file with Node's type stripping.
/** The directory could not give a fresh answer; the caller may retry after `retryAfterSeconds`. */
export class GroupsUnavailable extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, options?: ErrorOptions) {
    super('groups snapshot unavailable', options);
    this.name = 'GroupsUnavailable';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Seconds until a read that takes up to `readTimeoutMs` has finished, plus a margin. */
export function retryAfterSeconds(readTimeoutMs: number): number {
  return Math.ceil((readTimeoutMs + retryMarginMs) / 1000);
}

export function rolesFrom(groups: readonly string[], roleGroups: RoleGroups): readonly AppRole[] {
  const held = new Set(groups);
  // eslint-disable-next-line security/detect-object-injection -- role is one of the constant appRoles
  return appRoles.filter((role) => held.has(roleGroups[role]));
}

/** The snapshot's roles while it is fresh (age within 60 s, inclusive); otherwise rejects. */
export function rolesAt(
  snapshot: Pick<Membership, 'roles' | 'observedAt'>,
  nowMs: number,
): readonly AppRole[] {
  const ageMs = nowMs - Date.parse(snapshot.observedAt);
  if (!(ageMs >= -futureSkewMs && ageMs <= maxSnapshotAgeMs)) {
    throw new GroupsUnavailable(retryAfterSeconds(0));
  }
  return snapshot.roles;
}

/** Background checks retry over about a minute, then treat the user as holding no roles. */
const backgroundRetryDelaysMs = [10_000, 20_000, 30_000] as const;

export const groupsSnapshotStale = 'groups_snapshot_stale' as const;

/**
 * Runs `read` for a check with no caller waiting. A retryable failure is retried after each
 * delay; when the last attempt also fails, returns `groups_snapshot_stale` instead of throwing.
 * When `signal` aborts (the job was cancelled or hit its deadline), it stops at once with the
 * signal's reason: no further attempt runs and the pause in between ends.
 */
export async function readInBackground<T>(
  read: () => Promise<T>,
  options: {
    readonly retryable?: (error: unknown) => boolean;
    readonly signal?: AbortSignal;
  } = {},
): Promise<T | typeof groupsSnapshotStale> {
  const retryable = options.retryable ?? ((error) => error instanceof GroupsUnavailable);
  for (const delayMs of [...backgroundRetryDelaysMs, undefined]) {
    options.signal?.throwIfAborted();
    try {
      return await read();
    } catch (error) {
      if (!retryable(error)) throw error;
    }
    if (delayMs !== undefined) await pause(delayMs, options.signal);
  }
  console.error(
    JSON.stringify({ level: 'error', component: 'directory', event: groupsSnapshotStale }),
  );
  return groupsSnapshotStale;
}

/** Waits `ms` unless `signal` aborts first, including while the last read was still running. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

const snapshotSchema = z.strictObject({
  sub: z.string().min(1),
  groups: z.array(z.string().min(1)),
  observedAt: z.iso.datetime(),
});

/** Reads per-user snapshots from the fake directory at `baseUrl` (local stack and CI only). */
export function createHttpGroupReader(options: {
  readonly baseUrl: string;
  readonly roleGroups: RoleGroups;
  readonly now?: () => number;
}): GroupReader {
  const baseUrl = new URL(options.baseUrl);
  const clock = options.now ?? Date.now;
  return async (sub) => {
    const startedAt = clock();
    const groups = await fetchGroups(baseUrl, sub, startedAt);
    const snapshot = { ...groups, roles: rolesFrom(groups.groups, options.roleGroups) };
    rolesAt(snapshot, clock());
    return snapshot;
  };
}

async function fetchGroups(
  baseUrl: URL,
  sub: string,
  startedAt: number,
): Promise<Omit<DirectorySnapshot, 'roles'>> {
  const unavailable = (cause?: unknown) =>
    new GroupsUnavailable(retryAfterSeconds(httpTimeoutMs), { cause });
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(new URL(`/snapshots/${encodeURIComponent(sub)}`, baseUrl), {
      redirect: 'error',
      signal: AbortSignal.timeout(httpTimeoutMs),
    });
    if (response.status === 404) {
      return { sub, groups: [], observedAt: new Date(startedAt).toISOString() };
    }
    if (!response.ok) throw unavailable();
    body = await response.json();
  } catch (error) {
    throw error instanceof GroupsUnavailable ? error : unavailable(error);
  }
  const parsed = snapshotSchema.safeParse(body);
  if (!parsed.success || parsed.data.sub !== sub) throw unavailable();
  return parsed.data;
}
