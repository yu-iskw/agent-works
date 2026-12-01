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
