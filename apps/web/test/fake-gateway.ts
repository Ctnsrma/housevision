import { vi } from 'vitest';

type Handler = (req: { method: string; path: string; body: any; headers: Record<string, string> }) => Reply | Promise<Reply>;
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

/** A stand-in for the gateway: routes "METHOD /path" (query ignored unless the key has one) to handlers, and records calls. */
export function fakeGateway(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: any; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init.method ?? 'GET';
    const headers = (init.headers ?? {}) as Record<string, string>;
    const req = { method, path: url.pathname + url.search, body: init.body ? JSON.parse(String(init.body)) : undefined, headers };
    calls.push(req);
    const h = routes[`${method} ${url.pathname}${url.search}`] ?? routes[`${method} ${url.pathname}`];
    const out: Reply = h ? await h(req) : { status: 404, body: { title: 'Not found', status: 404 } };
    const status = out.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(out.body ?? {}), {
      status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', ...out.headers },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

export const tokens = (n = 1) => ({
  accessToken: `access-${n}`, tokenType: 'Bearer', expiresIn: 300, refreshToken: `refresh-${n}`, refreshExpiresAt: '2027-01-30T00:00:00.000Z',
});
