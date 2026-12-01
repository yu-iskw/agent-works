import { once } from 'node:events';

import { IAP_ASSERTION_HEADER } from '@agent-works/domain';
import { expect, test, vi } from 'vitest';

import { createWebServer } from '../../src/server.js';

import type { Server } from 'node:http';

const task = {
  id: 'task-1',
  createdBySub: 'alice-private-canary',
  status: 'COMPLETED',
  objectiveDigest: 'a'.repeat(64),
  skillVersion: 'incident-analysis@1',
  agentVersion: 'agent@1',
  policyVersion: 'policy@1',
  budget: 1,
  version: 1,
  createdAt: '2026-10-10T00:00:00.000Z',
  updatedAt: '2026-10-10T00:01:00.000Z',
};

const apiUrl = 'http://api.example';

function inputUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

async function open(load: typeof fetch) {
  const server = createWebServer({ apiUrl, fetch: load }).listen(0, '127.0.0.1');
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

test('owner sees their task while another user cannot read the same URL or canary', async () => {
  const load = vi.fn<typeof fetch>((_input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get(IAP_ASSERTION_HEADER) === 'signed-user-a')
      return Promise.resolve(Response.json(task));
    return Promise.resolve(
      Response.json({ error: 'forbidden', leakedCanary: task.createdBySub }, { status: 403 }),
    );
  });
  const { server, url } = await open(load);
  try {
    const path = '/tasks/task-1';
    const owner = await fetch(`${url}${path}?subject=mallory`, {
      headers: {
        [IAP_ASSERTION_HEADER]: 'signed-user-a',
        authorization: 'Bearer mallory',
        cookie: 'session=mallory',
        'x-user-id': 'mallory',
      },
    });
    expect(owner.status).toBe(200);
    expect(owner.headers.get('cache-control')).toBe('no-store');
    expect(owner.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await owner.json()).toEqual(task);

    const other = await fetch(`${url}${path}`, {
      headers: { [IAP_ASSERTION_HEADER]: 'signed-user-b' },
    });
    expect(other.status).toBe(403);
    expect(other.headers.get('cache-control')).toBe('no-store');
    expect(await other.text()).not.toContain(task.createdBySub);
    expect(load).toHaveBeenCalledTimes(2);
    const call = load.mock.calls[0];
    expect(call[0]).toEqual(new URL(`${apiUrl}/v1/tasks/task-1`));
    expect(call[1]).toEqual(
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
        redirect: 'manual',
        headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
      }),
    );
  } finally {
    await close(server);
  }
});

test('missing identity and malformed task paths never reach the API', async () => {
  const load = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(task)));
  const { server, url } = await open(load);
  try {
    const withoutIdentity = await fetch(`${url}/tasks/task-1`);
    expect(withoutIdentity.status).toBe(401);
    for (const path of [
      '/tasks/task-1/extra',
      '/tasks/task-1%2Fother',
      '/tasks/%2e%2e%2Fadmin',
      '/tasks/',
    ]) {
      const reply = await fetch(`${url}${path}`, {
        headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
      });
      expect(reply.status).toBe(404);
    }
    const mutating = await fetch(`${url}/tasks/task-1`, {
      method: 'POST',
      headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
    });
    expect(mutating.status).toBe(404);
    expect(load).not.toHaveBeenCalled();
  } finally {
    await close(server);
  }
});

test.each([403, 404])('upstream %s denial never reflects its response body', async (status) => {
  const { server, url } = await open(() =>
    Promise.resolve(Response.json({ private: task.createdBySub }, { status })),
  );
  try {
    const response = await fetch(`${url}/tasks/task-1`, {
      headers: { [IAP_ASSERTION_HEADER]: 'signed-user-b' },
    });
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain(task.createdBySub);
  } finally {
    await close(server);
  }
});

test.each(['wrong-id', 'invalid-schema', 'redirect', 'unavailable', 'transport'] as const)(
  '%s API failures are fail-closed and redact upstream data',
  async (scenario) => {
    const load: typeof fetch = () => {
      if (scenario === 'transport') return Promise.reject(new Error('private upstream credential'));
      if (scenario === 'redirect')
        return Promise.resolve(
          new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
        );
      if (scenario === 'unavailable')
        return Promise.resolve(new Response(task.createdBySub, { status: 503 }));
      return Promise.resolve(
        Response.json(
          scenario === 'wrong-id'
            ? { ...task, id: 'different-task' }
            : { private: task.createdBySub },
        ),
      );
    };
    const { server, url } = await open(load);
    try {
      const response = await fetch(`${url}/tasks/task-1`, {
        headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
        redirect: 'manual',
      });
      const expected = scenario === 'wrong-id' || scenario === 'invalid-schema' ? 502 : 503;
      expect(response.status).toBe(expected);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = await response.text();
      expect(body).not.toContain(task.createdBySub);
      expect(body).not.toContain('private upstream credential');
      expect(response.headers.get('location')).toBeNull();
    } finally {
      await close(server);
    }
  },
);

test('owner reads an artifact; other users, random ids and lists reveal nothing', async () => {
  const canary = 'artifact-private-canary';
  const load = vi.fn<typeof fetch>((input, init) => {
    const headers = new Headers(init?.headers);
    const owner = headers.get(IAP_ASSERTION_HEADER) === 'signed-user-a';
    const known = inputUrl(input).endsWith('/v1/artifacts/art-1');
    if (owner && known) return Promise.resolve(Response.json({ text: canary }));
    return Promise.resolve(Response.json({ error: 'not_found', leaked: canary }, { status: 404 }));
  });
  const { server, url } = await open(load);
  try {
    const own = await fetch(`${url}/artifacts/art-1`, {
      headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
    });
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ text: canary });
    for (const [assertion, id] of [
      ['signed-user-b', 'art-1'],
      ['signed-outsider', 'art-1'],
      ['signed-user-a', 'random-id'],
    ]) {
      const reply = await fetch(`${url}/artifacts/${id}`, {
        headers: { [IAP_ASSERTION_HEADER]: assertion },
      });
      expect(reply.status).toBe(404);
      expect(await reply.text()).not.toContain(canary);
    }
    for (const path of ['/artifacts', '/artifacts/', '/tasks', '/artifacts/art-1/versions']) {
      const reply = await fetch(`${url}${path}?page=2&limit=1000`, {
        headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
      });
      expect(reply.status).toBe(404);
      expect(await reply.text()).not.toContain(canary);
    }
    expect(load).toHaveBeenCalledTimes(4);
  } finally {
    await close(server);
  }
});

test('forged identity headers and ids are never forwarded or trusted', async () => {
  const load = vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 })),
  );
  const { server, url } = await open(load);
  try {
    const reply = await fetch(`${url}/tasks/task-1?sub=alice&userId=alice`, {
      headers: {
        [IAP_ASSERTION_HEADER]: 'forged',
        'x-segment-assertion': 'alice',
        'x-fake-user': 'alice',
      },
    });
    expect(reply.status).toBe(404);
    const init = load.mock.calls[0][1];
    expect(init?.headers).toEqual({ [IAP_ASSERTION_HEADER]: 'forged' });
    expect(inputUrl(load.mock.calls[0][0])).not.toContain('alice');
  } finally {
    await close(server);
  }
});

test('a stale groups 503 passes Retry-After to the browser; other failures add none', async () => {
  let hint: string | undefined = '6';
  const load: typeof fetch = () =>
    Promise.resolve(
      Response.json(
        { error: 'unavailable' },
        { status: 503, headers: hint === undefined ? {} : { 'retry-after': hint } },
      ),
    );
  const { server, url } = await open(load);
  try {
    const read = () =>
      fetch(`${url}/tasks/task-1`, { headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' } });
    const stale = await read();
    expect(stale.status).toBe(503);
    expect(stale.headers.get('retry-after')).toBe('6');
    hint = 'soon';
    expect((await read()).headers.get('retry-after')).toBeNull();
    hint = undefined;
    expect((await read()).headers.get('retry-after')).toBeNull();
  } finally {
    await close(server);
  }
});

test('waits out a slow aw-api answer, such as an on-the-spot groups refresh', async () => {
  // Like real fetch, the stub rejects when the handler's timeout signal fires first.
  const delayed: typeof fetch = (_input, init) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json(task)), 3_000);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      });
    });
  const { server, url } = await open(delayed);
  try {
    const response = await fetch(`${url}/tasks/task-1`, {
      headers: { [IAP_ASSERTION_HEADER]: 'signed-user-a' },
    });
    expect(response.status).toBe(200);
  } finally {
    await close(server);
  }
}, 10_000);
