import { localRoleGroups } from './auth/directory.js';

import type { RoleGroups } from './auth/directory.js';

export type RunnerKind = 'scripted' | 'adk';

/** `http` reads the fake directory (local stack and CI); `cloud_identity` reads Workspace groups. */
export type DirectoryConfig =
  | { readonly provider: 'http'; readonly url: string; readonly roleGroups: RoleGroups }
  | { readonly provider: 'cloud_identity'; readonly roleGroups: RoleGroups };

type Env = Readonly<Record<string, string | undefined>>;

export type Config = {
  readonly port: number;
  readonly databaseUrl: string;
  readonly driveUrl: string;
  readonly directory: DirectoryConfig;
  readonly llmUrl: string;
  readonly incident?: {
    readonly incidentsUrl: string;
    readonly ticketsUrl: string;
    readonly model: string;
  };
  readonly oauthRedirectUri: string;
  readonly iap: {
    readonly jwksUrl: string;
    readonly issuer: string;
    readonly audience: string;
  };
};

export function readRunnerKind(env: Env): RunnerKind {
  return env.AGENT_RUNNER === 'adk' ? 'adk' : 'scripted';
}

export function loadConfig(env: Env): Config {
  const missing: string[] = [];
  const databaseUrl = read(env.DATABASE_URL, 'DATABASE_URL', missing);
  const driveUrl = read(env.DRIVE_URL, 'DRIVE_URL', missing);
  const directory = readDirectory(env, missing);
  const llmUrl = read(env.LLM_URL, 'LLM_URL', missing);
  const jwksUrl = read(env.IAP_JWKS_URL, 'IAP_JWKS_URL', missing);
  const issuer = read(env.IAP_ISSUER, 'IAP_ISSUER', missing);
  const audience = read(env.IAP_AUDIENCE, 'IAP_AUDIENCE', missing);
  const port = readPort(env.PORT, missing);
  if (
    missing.length > 0 ||
    databaseUrl === undefined ||
    driveUrl === undefined ||
    directory === undefined ||
    llmUrl === undefined ||
    jwksUrl === undefined ||
    issuer === undefined ||
    audience === undefined ||
    port === undefined
  ) {
    throw new Error(`missing env: ${missing.join(', ')}`);
  }
  return {
    port,
    databaseUrl,
    driveUrl,
    directory,
    llmUrl,
    ...incidentConfig(env),
    oauthRedirectUri: env.OAUTH_REDIRECT_URI ?? 'http://localhost:8081/oauth/callback',
    iap: { jwksUrl, issuer, audience },
  };
}

/** Parses the directory settings alone, for processes that need nothing else from `loadConfig`. */
export function readDirectoryConfig(env: Env): DirectoryConfig {
  const missing: string[] = [];
  const directory = readDirectory(env, missing);
  if (directory === undefined) throw new Error(`missing env: ${missing.join(', ')}`);
  return directory;
}

const roleGroupVars = {
  Employee: 'DIRECTORY_USERS_GROUP',
  Reviewer: 'DIRECTORY_REVIEWERS_GROUP',
  Admin: 'DIRECTORY_ADMINS_GROUP',
} as const;

function readDirectory(env: Env, missing: string[]): DirectoryConfig | undefined {
  const provider = env.DIRECTORY_PROVIDER ?? 'http';
  if (provider === 'http') {
    const url = read(env.DIRECTORY_URL, 'DIRECTORY_URL', missing);
    const roleGroups = readRoleGroups(env, missing, localRoleGroups);
    return url === undefined || roleGroups === undefined
      ? undefined
      : { provider, url, roleGroups };
  }
  if (provider === 'cloud_identity') {
    // Every environment names its own groups; a default would let one environment's users in.
    const roleGroups = readRoleGroups(env, missing);
    return roleGroups === undefined ? undefined : { provider, roleGroups };
  }
  missing.push('DIRECTORY_PROVIDER');
  return undefined;
}

function readRoleGroups(
  env: Env,
  missing: string[],
  fallback?: RoleGroups,
): RoleGroups | undefined {
  const before = missing.length;
  const group = (role: keyof typeof roleGroupVars): string => {
    // eslint-disable-next-line security/detect-object-injection -- keys of a constant table
    const name = roleGroupVars[role];
    // eslint-disable-next-line security/detect-object-injection -- keys of a constant table
    const value = env[name]?.trim() || fallback?.[role];
    if (value === undefined) missing.push(name);
    else if (!/^[^@\s]+@[^@\s]+$/.test(value)) missing.push(`${name} (not a group address)`);
    return value ?? '';
  };
  const roleGroups = {
    Employee: group('Employee'),
    Reviewer: group('Reviewer'),
    Admin: group('Admin'),
  };
  return missing.length === before ? roleGroups : undefined;
}

function read(value: string | undefined, name: string, missing: string[]): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    missing.push(name);
    return undefined;
  }
  return value;
}

function readPort(value: string | undefined, missing: string[]): number | undefined {
  if (value === undefined || value.length === 0) return 8080;
  if (!/^\d+$/.test(value)) {
    missing.push('PORT');
    return undefined;
  }
  const port = Number(value);
  if (port > 65_535) {
    missing.push('PORT');
    return undefined;
  }
  return port;
}

function incidentConfig(env: Env): Pick<Config, 'incident'> {
  if (!env.INCIDENTS_URL || !env.TICKETS_URL) return {};
  return {
    incident: {
      incidentsUrl: env.INCIDENTS_URL,
      ticketsUrl: env.TICKETS_URL,
      model: env.INCIDENT_MODEL ?? 'gemini',
    },
  };
}
