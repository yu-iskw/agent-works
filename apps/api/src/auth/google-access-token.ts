import { GoogleAuth } from 'google-auth-library';

/** Returns a bearer token for this process's own service account. */
export type AccessToken = () => Promise<string>;

export function googleAccessToken(scope: string): AccessToken {
  const auth = new GoogleAuth({ scopes: [scope] });
  return async () => {
    const token = await auth.getAccessToken();
    if (typeof token !== 'string' || token === '') throw new Error('no access token');
    return token;
  };
}
