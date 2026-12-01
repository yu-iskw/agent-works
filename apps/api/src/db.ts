import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import postgres from 'postgres';

const lockId = 7001;
/** Applied in this order under `lockId`; every other migration has its own owner and lock. */
const migrationNames = ['0001_audit.sql', '0002_ask_reservation.sql', '0035_principals.sql'];
const migrationDir = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function openDatabase(url: string): Promise<postgres.Sql> {
  // `create table if not exists` notices on every start are noise, not signal.
  const sql = postgres(url, { onnotice: () => undefined });
  const migrations = migrationNames.map(
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed bundled migration files
    (name) => [name, readFileSync(resolve(migrationDir, name), 'utf8')] as const,
  );
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${lockId})`;
    await tx`create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )`;
    for (const [name, body] of migrations) await applyMigration(tx, name, body);
  });
  return sql;
}

/** Runs `body` once per `name`, inside the caller's transaction, and records it. */
export async function applyMigration(
  tx: postgres.TransactionSql,
  name: string,
  body: string,
): Promise<void> {
  const applied = await tx<{ name: string }[]>`
    select name from schema_migrations where name = ${name}
  `;
  if (applied.length > 0) return;
  await tx.unsafe(body);
  await tx`insert into schema_migrations (name) values (${name})`;
}
