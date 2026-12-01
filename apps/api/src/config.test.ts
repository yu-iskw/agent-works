import { describe, expect, it } from 'vitest';

import { localRoleGroups } from './auth/directory.js';
import { loadConfig, readDirectoryConfig } from './config.js';

const base = {
  DATABASE_URL: 'postgres://db/aw',
  DRIVE_URL: 'https://drive.test',
  LLM_URL: 'https://llm.test',
  IAP_JWKS_URL: 'https://www.gstatic.com/iap/verify/public_key-jwk',
  IAP_ISSUER: 'https://cloud.google.com/iap',
  IAP_AUDIENCE: '/projects/1/locations/asia-northeast1/services/aw-web',
};
const devGroups = {
  DIRECTORY_USERS_GROUP: 'agent-users-dev@corp.test',
  DIRECTORY_REVIEWERS_GROUP: 'agent-reviewers-dev@corp.test',
  DIRECTORY_ADMINS_GROUP: 'agent-admins-dev@corp.test',
};

describe('directory settings', () => {
  it('defaults to the http fake directory with the local role groups', () => {
    expect(loadConfig({ ...base, DIRECTORY_URL: 'http://directory:8086' }).directory).toEqual({
      provider: 'http',
      url: 'http://directory:8086',
      roleGroups: localRoleGroups,
    });
  });

  it('lets an http environment override its role groups', () => {
    const directory = readDirectoryConfig({ DIRECTORY_URL: 'http://directory:8086', ...devGroups });
    expect(directory.roleGroups).toEqual({
      Employee: 'agent-users-dev@corp.test',
      Reviewer: 'agent-reviewers-dev@corp.test',
      Admin: 'agent-admins-dev@corp.test',
    });
  });

  it('reads cloud_identity with the environment groups and no DIRECTORY_URL', () => {
    expect(
      loadConfig({ ...base, DIRECTORY_PROVIDER: 'cloud_identity', ...devGroups }),
    ).toMatchObject({
      directory: {
        provider: 'cloud_identity',
        roleGroups: { Employee: 'agent-users-dev@corp.test' },
      },
    });
  });

  it('requires every role group for cloud_identity, never falling back to the local ones', () => {
    expect(() =>
      readDirectoryConfig({
        DIRECTORY_PROVIDER: 'cloud_identity',
        DIRECTORY_USERS_GROUP: 'agent-users-dev@corp.test',
      }),
    ).toThrow('missing env: DIRECTORY_REVIEWERS_GROUP, DIRECTORY_ADMINS_GROUP');
  });

  it.each([
    [{ DIRECTORY_PROVIDER: 'ldap' }, 'DIRECTORY_PROVIDER'],
    [{}, 'DIRECTORY_URL'],
    [
      { DIRECTORY_URL: 'http://directory:8086', DIRECTORY_ADMINS_GROUP: 'admins' },
      'DIRECTORY_ADMINS_GROUP',
    ],
    [
      { DIRECTORY_URL: 'http://directory:8086', DIRECTORY_USERS_GROUP: 'a b@corp.test' },
      'DIRECTORY_USERS_GROUP',
    ],
  ])('rejects %j by naming %s', (env, name) => {
    expect(() => loadConfig({ ...base, ...env })).toThrow(name);
  });
});
