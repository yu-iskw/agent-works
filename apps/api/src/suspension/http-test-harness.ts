import { IncomingMessage, ServerResponse, createServer } from 'node:http';
import { Socket } from 'node:net';

import type { OutgoingHttpHeaders, RequestListener } from 'node:http';

/** Server-level request dispatch, independent of localhost socket permissions. */
export function listenerFetch(listener: RequestListener): typeof fetch {
  const server = createServer(listener);
  return (input, init) =>
    new Promise((resolve, reject) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const request = new IncomingMessage(new Socket());
      request.url = url.pathname;
      request.method = init?.method ?? 'GET';
      request.headers = Object.fromEntries(new Headers(init?.headers).entries());
      request.headers.host = url.host;
      const response = new ServerResponse(request);
      // Headers passed to writeHead never reach getHeaders(); store them so end() sees every one.
      const writeHead = response.writeHead.bind(response);
      response.writeHead = (status: number, ...rest: unknown[]) => {
        const given = rest.find((part) => typeof part === 'object' && part !== null);
        if (given !== undefined && !Array.isArray(given))
          for (const [name, value] of Object.entries(given as OutgoingHttpHeaders))
            if (value !== undefined) response.setHeader(name, value);
        return writeHead(status);
      };
      response.end = ((chunk?: string | Buffer) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.getHeaders()))
          for (const item of [value ?? []].flat()) headers.append(name, String(item));
        resolve(
          new Response(chunk === undefined ? '' : String(chunk), {
            status: response.statusCode,
            headers,
          }),
        );
        return response;
      }) as typeof response.end;
      request.on('error', reject);
      response.on('error', reject);
      server.emit('request', request, response);
      if (init?.body !== undefined && init.body !== null) request.push(bodyText(init.body));
      request.push(null);
    });
}

function bodyText(body: BodyInit): string {
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  throw new Error('Unsupported test request body');
}
