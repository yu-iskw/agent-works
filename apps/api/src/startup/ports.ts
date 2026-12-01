import { createScriptedRunner } from '../agent/scripted-runner.js';
import { createCloudIdentityGroups } from '../auth/cloud-identity-groups.js';
import {
  GroupsUnavailable,
  createHttpGroupReader,
  retryAfterSeconds,
  rolesAt,
} from '../auth/directory.js';
import { createIapVerifier } from '../auth/iap.js';
import { recordPrincipals } from '../auth/principals.js';
import { createHttpOAuthProvider } from '../credentials/provider.js';
import { createHttpDrive } from '../retrieval/http-drive.js';

import type { GroupReader } from '../auth/directory.js';
import type { Principals } from '../auth/principals.js';
import type { Config, DirectoryConfig } from '../config.js';

type Env = Readonly<Record<string, string | undefined>>;

/** Builds the network-facing adapters from configuration. Construction makes no network call. */
export function buildProviderPorts(
  config: Config,
  env: Env,
  now: () => Date,
  principals: Principals,
) {
  const oauthUrl = env.OAUTH_URL;
  const groups = groupReader(config.directory, principals, now);
  const verify = createIapVerifier(config.iap);
  return {
    // Only Workspace groups are keyed by email, so only they need the principals table.
    iap:
      config.directory.provider === 'cloud_identity'
        ? recordPrincipals(verify, principals)
        : verify,
    groups,
    rolesFor: async (sub: string) => rolesAt(await groups(sub), now().getTime()),
    drive: createHttpDrive({
      baseUrl: config.driveUrl,
      directoryUrl: config.directory.provider === 'http' ? config.directory.url : undefined,
      workerToken: env.AW_DEV_STACK === '1' ? env.DRIVE_WORKER_TOKEN : undefined,
      now,
    }),
    oauthUrl,
    oauthProvider:
      oauthUrl === undefined
        ? undefined
        : createHttpOAuthProvider(oauthUrl, config.oauthRedirectUri, env.OAUTH_PUBLIC_URL),
    runner: (model?: string) => createScriptedRunner({ baseUrl: config.llmUrl, model }),
  };
}

/** Every group reader in aw-api goes through this one port. */
function groupReader(
  directory: DirectoryConfig,
  principals: Principals,
  now: () => Date,
): GroupReader {
  if (directory.provider === 'http') {
    return createHttpGroupReader({ baseUrl: directory.url, roleGroups: directory.roleGroups });
  }
  const membership = createCloudIdentityGroups({ roleGroups: directory.roleGroups });
  return async (sub) => {
    const email = await principals.emailFor(sub).catch((cause: unknown) => {
      // The sub cannot be matched to group members right now: retryable, like a stale snapshot.
      throw new GroupsUnavailable(retryAfterSeconds(0), { cause });
    });
    // No principals row: no roles, whatever the groups say, so no snapshot is needed.
    if (email === undefined) return { sub, groups: [], roles: [], observedAt: now().toISOString() };
    return { sub, ...(await membership(email)) };
  };
}
