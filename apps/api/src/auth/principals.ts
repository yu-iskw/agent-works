import { maxSnapshotAgeMs } from './directory.js';
import { Unavailable } from './iap.js';

import type { VerifyAssertion } from './iap.js';
import type postgres from 'postgres';

/** Maps each IAP `sub` to the email its last verified assertion carried. No row means no roles. */
export type Principals = {
  record(sub: string, email: string): Promise<void>;
  emailFor(sub: string): Promise<string | undefined>;
};

/** Emails are reused for as long as a groups snapshot, so a renamed address is seen within 60 s. */
const emailTtlMs = maxSnapshotAgeMs;

export function createPostgresPrincipals(
  sql: postgres.Sql,
  now: () => number = Date.now,
): Principals {
  const known = new Map<string, { readonly email: string; readonly at: number }>();
  return {
    async record(sub, email) {
      const cached = known.get(sub);
      if (cached?.email === email && now() - cached.at <= emailTtlMs) return;
      await sql`
        insert into principals (sub, email) values (${sub}, ${email})
        on conflict (sub) do update set email = excluded.email, updated_at = now()
      `;
      known.set(sub, { email, at: now() });
    },
    async emailFor(sub) {
      const cached = known.get(sub);
      if (cached !== undefined && now() - cached.at <= emailTtlMs) return cached.email;
      const rows = await sql<{ email: string }[]>`select email from principals where sub = ${sub}`;
      const email = rows.at(0)?.email;
      if (email === undefined) known.delete(sub);
      else known.set(sub, { email, at: now() });
      return email;
    },
  };
}

/** Verifies the IAP assertion, then records the caller's email before any role lookup. */
export function recordPrincipals(verify: VerifyAssertion, principals: Principals): VerifyAssertion {
  return async (assertion) => {
    const caller = await verify(assertion);
    if (caller.email !== undefined) {
      try {
        await principals.record(caller.sub, caller.email.toLowerCase());
      } catch (error) {
        throw new Unavailable('principals', { cause: error });
      }
    }
    return caller;
  };
}
