import { describe, expect, it, vi } from 'vitest';

import { metadataIdToken, readApiFetch, withServiceIdentity } from './service-identity.js';

const apiUrl = 'https://aw-api-123456789012.asia-northeast1.run.app';
const now = 1_800_000_000_000;

function idToken(exp: number, marker = 'sa'): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part({ exp, sub: marker })}.signature`;
}

function metadata(tokens: string[]) {
  return vi.fn<typeof fetch>(() => {
    const token = tokens.shift();
    return Promise.resolve(
      token === undefined ? new Response('', { status: 500 }) : new Response(token),
    );
  });
}

function sent(api: ReturnType<typeof vi.fn<typeof fetch>>, call = 0): Headers {
  return new Headers(api.mock.calls.at(call)?.[1]?.headers);
}

const href = (input: Parameters<typeof fetch>[0]) =>
  input instanceof Request ? input.url : input.toString();

describe('metadataIdToken', () => {
  it('asks the metadata server for an ID token with the aw-api audience', async () => {
    const load = metadata([idToken(now / 1000 + 3600)]);
    await metadataIdToken(apiUrl, load, () => now)();
    const [url, init] = load.mock.calls[0];
    expect(href(url)).toBe(
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(apiUrl)}&format=full`,
    );
    expect(new Headers(init?.headers).get('metadata-flavor')).toBe('Google');
  });

  it('reuses the token until five minutes before exp, then mints a new one', async () => {
    let clock = now;
    const exp = now / 1000 + 3600;
    const load = metadata([idToken(exp, 'first'), idToken(exp + 3600, 'second')]);
    const token = metadataIdToken(apiUrl, load, () => clock);
    const first = await token();
    clock = (exp - 301) * 1000;
    expect(await token()).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
    clock = (exp - 299) * 1000;
    expect(await token()).not.toBe(first);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shares one metadata call between concurrent requests', async () => {
    const load = metadata([idToken(now / 1000 + 3600)]);
    const token = metadataIdToken(apiUrl, load, () => now);
    const [a, b] = await Promise.all([token(), token()]);
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a metadata error status', () => Promise.resolve(new Response('', { status: 404 }))],
    ['an unreachable metadata server', () => Promise.reject(new Error('ENOTFOUND'))],
    ['a token without exp', () => Promise.resolve(new Response('not-a-jwt'))],
  ])('rejects on %s and retries on the next call', async (_name, failure) => {
    const load = vi
      .fn<typeof fetch>(failure)
      .mockResolvedValueOnce(new Response('', { status: 503 }));
    const token = metadataIdToken(apiUrl, load, () => now);
    await expect(token()).rejects.toThrow();
    await expect(token()).rejects.toThrow();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('withServiceIdentity', () => {
  it('replaces any Authorization on aw-api calls with the service token and keeps the user assertion', async () => {
    const api = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const call = withServiceIdentity(api, apiUrl, () => Promise.resolve('sa-token'));
    await call(new URL('/v1/ask', apiUrl), {
      method: 'POST',
      headers: { authorization: 'Bearer user-token', 'x-goog-iap-jwt-assertion': 'user-token' },
    });
    expect(sent(api).get('authorization')).toBe('Bearer sa-token');
    expect(sent(api).get('x-goog-iap-jwt-assertion')).toBe('user-token');
    expect(api.mock.calls[0][1]?.method).toBe('POST');
  });

  it('never sends the service token to another host', async () => {
    const other = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const token = vi.fn(() => Promise.resolve('sa-token'));
    await withServiceIdentity(other, apiUrl, token)('https://oauth.example.test/start');
    expect(sent(other).get('authorization')).toBeNull();
    expect(token).not.toHaveBeenCalled();
  });

  it('makes no call to aw-api when no token can be minted', async () => {
    const api = vi.fn<typeof fetch>();
    const call = withServiceIdentity(api, apiUrl, () => Promise.reject(new Error('metadata')));
    await expect(call(new URL('/v1/ask', apiUrl))).rejects.toThrow('metadata');
    expect(api).not.toHaveBeenCalled();
  });
});

describe('readApiFetch', () => {
  it('keeps plain fetch for the local stack', () => {
    const load = vi.fn<typeof fetch>();
    expect(readApiFetch({ AW_DEV_STACK: '1' }, 'http://api:8080', load)).toBe(load);
  });

  it('attaches a service token everywhere else', async () => {
    const load = vi.fn<typeof fetch>((input) => {
      const url = href(input);
      let isMetadataHost = false;
      try {
        const parsed = new URL(url);
        isMetadataHost =
          parsed.protocol === 'http:' && parsed.hostname === 'metadata.google.internal';
      } catch {
        isMetadataHost = false;
      }
      return Promise.resolve(
        isMetadataHost ? new Response(idToken(Date.now() / 1000 + 3600)) : new Response('{}'),
      );
    });
    await readApiFetch({ API_AUDIENCE: apiUrl }, apiUrl, load)(new URL('/v1/ask', apiUrl));
    expect(sent(load, 1).get('authorization')).toMatch(/^Bearer /);
  });

  it.each([{}, { API_AUDIENCE: 'http://aw-api.internal' }, { API_AUDIENCE: 'aw-api' }])(
    'refuses to start without an https API_AUDIENCE (%j)',
    (env) => {
      expect(() => readApiFetch(env, apiUrl)).toThrow('API_AUDIENCE');
    },
  );
});
