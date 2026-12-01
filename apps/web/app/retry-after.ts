/**
 * Budget for each aw-web call to aw-api. aw-api may refresh its groups snapshot on the spot
 * (up to 5 s, ADR 0009) before it answers, so this leaves 3 s for the request itself. A later
 * call in the same page load finds the snapshot already refreshed.
 */
export const apiTimeoutMs = 8_000;

/**
 * ADR 0009: aw-api answers 503 with `Retry-After` while its groups snapshot is stale. aw-web
 * passes that header to the browser unchanged; it never invents one.
 */
export function retryAfter(upstream: Response): Readonly<Record<string, string>> {
  const value = upstream.status === 503 ? upstream.headers.get('retry-after') : null;
  return value !== null && /^\d{1,5}$/.test(value) ? { 'retry-after': value } : {};
}

/** An aw-api failure that keeps aw-api's retry hint for the browser. */
export class UpstreamUnavailable extends Error {
  readonly headers: Readonly<Record<string, string>>;
  constructor(upstream: Response) {
    super(`aw-api status ${upstream.status}`);
    this.name = 'UpstreamUnavailable';
    this.headers = retryAfter(upstream);
  }
}
