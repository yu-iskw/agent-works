import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

import { expect, test } from '@playwright/test';

const seededObservedAt = '2026-01-01T00:00:00.000Z';
const seededObservedMs = Date.parse(seededObservedAt);
const oneDayMs = 86_400_000;
const snapshot = {
  sub: 'bob',
  groups: ['agent-users@company.example'],
  observedAt: seededObservedAt,
};
const repoRoot = process.cwd();

let directoryUrl = '';
let closeDirectory: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/snapshots/bob') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(snapshot));
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('port');
  directoryUrl = `http://127.0.0.1:${address.port}`;
  closeDirectory = () =>
    new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
});

test.afterAll(async () => {
  await closeDirectory?.();
});

/** What aw-api's directory port answers for bob: roles, or a retryable outage (ADR 0009). */
type Answer =
  | { readonly roles: readonly string[] }
  | { readonly unavailable: true; readonly retryAfterSeconds: number };

function isAnswer(value: unknown): value is Answer {
  if (typeof value !== 'object' || value === null) return false;
  if ('roles' in value)
    return Array.isArray(value.roles) && value.roles.every((role) => typeof role === 'string');
  return (
    'unavailable' in value &&
    value.unavailable === true &&
    'retryAfterSeconds' in value &&
    typeof value.retryAfterSeconds === 'number'
  );
}

function rolesAt(nowMs?: number): Promise<Answer> {
  const clock = nowMs === undefined ? '' : `now: () => ${nowMs},`;
  const script = `
    import {
      GroupsUnavailable,
      createHttpGroupReader,
      localRoleGroups,
    } from './apps/api/src/auth/directory.ts';
    const read = createHttpGroupReader({
      baseUrl: ${JSON.stringify(directoryUrl)},
      roleGroups: localRoleGroups,
      ${clock}
    });
    let answer;
    try {
      // The reader itself refuses a snapshot older than 60 s at its clock.
      answer = { roles: (await read('bob')).roles };
    } catch (error) {
      if (!(error instanceof GroupsUnavailable)) throw error;
      answer = { unavailable: true, retryAfterSeconds: error.retryAfterSeconds };
    }
    process.stdout.write(JSON.stringify(answer));
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--experimental-strip-types', '--input-type=module', '-e', script],
      { cwd: repoRoot },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('close', (status) => {
      if (status !== 0) {
        reject(new Error(stderr || 'role resolver failed'));
        return;
      }
      const parsed: unknown = JSON.parse(stdout);
      if (!isAnswer(parsed)) {
        reject(new Error('directory port returned an unexpected value'));
        return;
      }
      resolve(parsed);
    });
  });
}

test('sec.stale-groups', async ({ page }) => {
  await page.goto(`${directoryUrl}/snapshots/bob`);
  await expect(page.locator('body')).toContainText('agent-users@company.example');
  const body: unknown = await (await page.request.get(`${directoryUrl}/snapshots/bob`)).json();
  expect(body).toEqual(snapshot);

  const rolesAtObservation = await rolesAt(seededObservedMs);
  expect(rolesAtObservation).toEqual({ roles: ['Employee'] });

  // A stale snapshot fails closed: no roles, only a retryable outage (aw-api answers 503).
  // 1 s is the stale-snapshot hint; a broken read would hint 3 s, so this pins the stale path.
  const stale = { unavailable: true, retryAfterSeconds: 1 };
  const rolesOneDayLater = await rolesAt(seededObservedMs + oneDayMs);
  expect(rolesOneDayLater).toEqual(stale);

  const rolesNow = await rolesAt();
  expect(rolesNow).toEqual(stale);

  await page.evaluate(
    (evidence) => {
      const pre = document.createElement('pre');
      pre.textContent = evidence;
      document.body.replaceChildren(pre);
    },
    JSON.stringify({ snapshot, rolesAtObservation, rolesOneDayLater, rolesNow }, null, 2),
  );
});
