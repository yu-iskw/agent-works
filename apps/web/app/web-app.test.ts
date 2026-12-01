import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

import { IAP_ASSERTION_HEADER } from '@agent-works/domain';
import { expect, test } from 'vitest';

import { createWebServer } from '../src/server.js';

import type { Server } from 'node:http';

async function open(load: typeof fetch) {
  const server = createWebServer({ apiUrl: 'http://api.example', fetch: load }).listen(
    0,
    '127.0.0.1',
  );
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

function ask(url: string) {
  return fetch(`${url}/`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      [IAP_ASSERTION_HEADER]: 'signed-user-a',
    },
    body: new URLSearchParams({ question: 'q', requestId: randomUUID() }).toString(),
  });
}

test('an ask refused for stale groups answers 503 with the API Retry-After', async () => {
  const { server, url } = await open(() =>
    Promise.resolve(
      Response.json({ error: 'unavailable' }, { status: 503, headers: { 'retry-after': '6' } }),
    ),
  );
  try {
    const response = await ask(url);
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('6');
    expect(await response.text()).toContain('The service is unavailable.');
  } finally {
    await close(server);
  }
});

test('an ask failure without a retry hint keeps the 200 failure page', async () => {
  const { server, url } = await open(() =>
    Promise.resolve(Response.json({ error: 'unavailable' }, { status: 503 })),
  );
  try {
    const response = await ask(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('retry-after')).toBeNull();
  } finally {
    await close(server);
  }
});
