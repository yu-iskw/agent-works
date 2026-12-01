import { execFileSync } from 'node:child_process';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase } from '../db.js';
import { startDisposablePostgres } from '../ledger/disposable-postgres.js';

import { Unauthenticated, Unavailable } from './iap.js';
import { createPostgresPrincipals, recordPrincipals } from './principals.js';

import type { Caller } from './iap.js';
import type { Principals } from './principals.js';
import type { DisposablePostgres } from '../ledger/disposable-postgres.js';
import type { Sql } from 'postgres';

function memoryPrincipals(): Principals & { readonly rows: Map<string, string> } {
  const rows = new Map<string, string>();
  return {
    rows,
    record: (sub, email) => {
      rows.set(sub, email);
      return Promise.resolve();
    },
    emailFor: (sub) => Promise.resolve(rows.get(sub)),
  };
}

const alice = { sub: 'alice-sub', assertion: 'a', email: 'Alice@Corp.Test' } as Caller;

describe('recordPrincipals', () => {
  it('records the verified sub and lowercase email before returning the caller', async () => {
    const principals = memoryPrincipals();
    const verify = recordPrincipals(() => Promise.resolve(alice), principals);
    await expect(verify('a')).resolves.toBe(alice);
    expect(principals.rows.get('alice-sub')).toBe('alice@corp.test');
  });

  it('writes no row for a caller whose assertion carries no email', async () => {
    const principals = memoryPrincipals();
    const caller = { sub: 'no-email', assertion: 'a' } as Caller;
    await recordPrincipals(() => Promise.resolve(caller), principals)('a');
    expect(principals.rows.size).toBe(0);
  });

  it('writes nothing when verification fails', async () => {
    const principals = memoryPrincipals();
    const verify = recordPrincipals(
      () => Promise.reject(new Unauthenticated('bad_signature')),
      principals,
    );
    await expect(verify('forged')).rejects.toBeInstanceOf(Unauthenticated);
    expect(principals.rows.size).toBe(0);
  });

  it('is unavailable, not authenticated, when the row cannot be written', async () => {
    const principals = {
      ...memoryPrincipals(),
      record: vi.fn(() => Promise.reject(new Error('db'))),
    };
    const verify = recordPrincipals(() => Promise.resolve(alice), principals);
    await expect(verify('a')).rejects.toBeInstanceOf(Unavailable);
  });
});

function dockerAvailable(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}
const live = dockerAvailable();
let database: DisposablePostgres | undefined;
let sql: Sql | undefined;
beforeAll(async () => {
  if (!live) return;
  database = await startDisposablePostgres();
  sql = await openDatabase(database.url);
}, 60000);
afterAll(async () => {
  await sql?.end({ timeout: 1 });
  await database?.stop();
});

describe.skipIf(!live)('Postgres principals', () => {
  it('maps a recorded sub to its email, and an unknown sub to no row', async () => {
    const principals = createPostgresPrincipals(sql!);
    await principals.record('p-1', 'one@corp.test');
    await expect(createPostgresPrincipals(sql!).emailFor('p-1')).resolves.toBe('one@corp.test');
    await expect(principals.emailFor('p-missing')).resolves.toBeUndefined();
  });

  it('keeps the latest email when a sub is recorded again', async () => {
    await createPostgresPrincipals(sql!).record('p-2', 'old@corp.test');
    await createPostgresPrincipals(sql!).record('p-2', 'new@corp.test');
    await expect(createPostgresPrincipals(sql!).emailFor('p-2')).resolves.toBe('new@corp.test');
  });
});
