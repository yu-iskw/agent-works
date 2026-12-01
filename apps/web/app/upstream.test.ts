import { once } from 'node:events';
import { createServer } from 'node:http';

import { IAP_ASSERTION_HEADER } from '@agent-works/domain';
import { expect, test } from 'vitest';

import { createWebServer } from '../src/server.js';

import { createMemoryWebApp } from './memory/runtime.js';

import type { Server } from 'node:http';

async function open(load: typeof fetch, app: 'web' | 'memory' = 'web') {
  const options = { apiUrl: 'http://api.example', fetch: load };
  const server = (
    app === 'web' ? createWebServer(options) : createServer(createMemoryWebApp(options))
  ).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('port');
  return { server, url: `http://127.0.0.1:${address.port}` };
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

const stale: typeof fetch = () =>
  Promise.resolve(
    Response.json({ error: 'unavailable' }, { status: 503, headers: { 'retry-after': '6' } }),
  );

test.each([
  ['/admin', 'web'],
  ['/schedules', 'web'],
  ['/memory', 'memory'],
] as const)(
  '%s passes aw-api stale-groups 503 and Retry-After to the browser',
  async (path, app) => {
    const { server, url } = await open(stale, app);
    try {
      const response = await fetch(`${url}${path}`, {
        headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
      });
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('6');
    } finally {
      await close(server);
    }
  },
);
