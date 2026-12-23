import { describe, it, expect } from 'vitest';
import { ProblemError } from '@housevision/shared';
import { readConfig } from '../src/config.js';
import { createHttpUpstream } from '../src/upstream.js';

const answer = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status });
const statusOf = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as ProblemError).status; } };

describe('upstream client', () => {
  it('forwards the caller\'s token and reads the right paths', async () => {
    const seen: [string, string][] = [];
    const up = createHttpUpstream({ design: 'http://design/', site: 'http://site' }, 500, (async (url: string, init: RequestInit) => {
      seen.push([url, (init.headers as Record<string, string>).authorization]);
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    await up.version('d', 'v', 'tok');
    await up.foundation('p', 2, 'rcc_frame', 'tok');
    expect(seen).toEqual([
      ['http://design/v1/designs/d/versions/v', 'Bearer tok'],
      ['http://site/v1/projects/p/site/foundation-suggestion?floors=2&constructionType=rcc_frame', 'Bearer tok'],
    ]);
  });

  it('keeps 404 and 401, turns "not yet" into 409, and fails closed on anything else', async () => {
    const with_ = (f: () => Promise<Response>) => createHttpUpstream({ design: 'http://d', site: 'http://s' }, 500, f as unknown as typeof fetch);
    expect(await statusOf(with_(answer(404)).design('x', 't'))).toBe(404);
    expect(await statusOf(with_(answer(401)).design('x', 't'))).toBe(401);
    const early = with_(answer(422, { detail: 'save requirements first' })).foundation('p', 1, 'rcc_frame', 't');
    await expect(early).rejects.toMatchObject({ status: 409, message: 'save requirements first' });
    expect(await statusOf(with_(answer(500)).design('x', 't'))).toBe(503);
    expect(await statusOf(with_(async () => { throw new TypeError('fetch failed'); }).design('x', 't'))).toBe(503);
  });
});

it('reads its configuration with the service defaults', () => {
  expect(readConfig({ DATABASE_URL: 'postgres://x@y/z' })).toMatchObject({ PORT: 4006, SERVICE_NAME: 'estimation-svc', DESIGN_URL: 'http://localhost:4004', UPSTREAM_TIMEOUT_MS: 2000 });
});
