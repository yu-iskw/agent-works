type Env = Readonly<Record<string, string | undefined>>;

/** Returns aw-web's own service-account ID token for aw-api, or rejects. */
export type ServiceToken = () => Promise<string>;

const metadataIdentityUrl =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';
const refreshBeforeExpiryMs = 300_000;
const metadataTimeoutMs = 2_000;

/** Mints the token from the Cloud Run metadata server and reuses it until five minutes before `exp`. */
export function metadataIdToken(
  audience: string,
  load: typeof fetch = fetch,
  now: () => number = Date.now,
): ServiceToken {
  let cached: { readonly token: string; readonly refreshAt: number } | undefined;
  let pending: Promise<string> | undefined;
  async function mint(): Promise<string> {
    const url = `${metadataIdentityUrl}?audience=${encodeURIComponent(audience)}&format=full`;
    const response = await load(url, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: AbortSignal.timeout(metadataTimeoutMs),
    });
    if (!response.ok) throw new Error(`metadata identity status ${response.status}`);
    const token = (await response.text()).trim();
    const exp = expiryOf(token);
    if (exp === undefined) throw new Error('metadata identity token has no exp');
    cached = { token, refreshAt: exp * 1000 - refreshBeforeExpiryMs };
    return token;
  }
  return () => {
    if (cached !== undefined && now() < cached.refreshAt) return Promise.resolve(cached.token);
    pending ??= mint().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

function expiryOf(token: string): number | undefined {
  const payload = token.split('.').at(1);
  if (payload === undefined || payload.length === 0) return undefined;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const exp = (claims as { exp?: unknown } | null)?.exp;
    return typeof exp === 'number' ? exp : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Calls to aw-api carry aw-web's own ID token in `Authorization`, replacing any other value, so
 * Cloud Run IAM admits them. Without a token the call is never made. Other hosts are untouched.
 */
export function withServiceIdentity(
  load: typeof fetch,
  apiUrl: string,
  token: ServiceToken,
): typeof fetch {
  const apiOrigin = new URL(apiUrl).origin;
  return async (input, init) => {
    const target = input instanceof Request ? input.url : input.toString();
    if (new URL(target).origin !== apiOrigin) return load(input, init);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    headers.set('authorization', `Bearer ${await token()}`);
    return load(input, { ...init, headers });
  };
}

/**
 * The fetch aw-web uses for aw-api. The local stack (AW_DEV_STACK=1) has no Cloud Run IAM and
 * keeps plain fetch; everywhere else API_AUDIENCE must name the https aw-api URL.
 */
export function readApiFetch(env: Env, apiUrl: string, load: typeof fetch = fetch): typeof fetch {
  if (env.AW_DEV_STACK === '1') return load;
  const audience = env.API_AUDIENCE;
  if (audience === undefined || !URL.canParse(audience) || !audience.startsWith('https://')) {
    throw new Error('API_AUDIENCE must be the https aw-api service URL');
  }
  return withServiceIdentity(load, apiUrl, metadataIdToken(audience, load));
}
