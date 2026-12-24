import { describe, it, expect } from 'vitest';
import { createHttpUpstream } from '../src/upstream.js';
import { readConfig } from '../src/config.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('upstream client', () => {
  it('forwards the caller\'s token, reads the right paths and keeps only what it needs', async () => {
    const seen: string[] = [];
    const up = createHttpUpstream({ design: 'http://design/', project: 'http://project' }, 500, async (u, init) => {
      seen.push(`${String(u)} ${new Headers(init?.headers).get('authorization')}`);
      if (String(u).endsWith('/members')) return json({ items: [{ userId: 'u1', role: 'owner', displayName: 'A', joinedAt: '' }] });
      if (String(u).includes('/versions/')) return json({ id: 'v', designId: 'd', number: 2, revision: 5, valid: true, hardViolations: 0, layout: {} });
      return json({ id: 'd', projectId: 'p', head: { revision: 5, layout: {} }, context: {} });
    });
    expect(await up.design('d', 't')).toEqual({ id: 'd', projectId: 'p', head: { revision: 5 } });
    expect(await up.version('d', 'v', 't')).toEqual({ id: 'v', designId: 'd', number: 2, revision: 5, valid: true, hardViolations: 0 });
    expect(await up.members('p', 't')).toEqual([{ userId: 'u1', role: 'owner' }]);
    expect(seen).toEqual(['http://design/v1/designs/d Bearer t', 'http://design/v1/designs/d/versions/v Bearer t', 'http://project/v1/projects/p/members Bearer t']);
  });

  it('keeps 404 and 401 and fails closed on anything else', async () => {
    const answer = (status: number) => createHttpUpstream({ design: 'http://d', project: 'http://p' }, 500, async () => json({}, status));
    await expect(answer(404).design('d', 't')).rejects.toMatchObject({ status: 404 });
    await expect(answer(401).members('p', 't')).rejects.toMatchObject({ status: 401 });
    await expect(answer(500).version('d', 'v', 't')).rejects.toMatchObject({ status: 503 });
    const down = createHttpUpstream({ design: 'http://d', project: 'http://p' }, 500, async () => { throw new Error('ECONNREFUSED'); });
    await expect(down.design('d', 't')).rejects.toMatchObject({ status: 503 });
  });
});

it('reads its configuration with the service defaults', () => {
  expect(readConfig({ DATABASE_URL: 'postgres://x/y' })).toMatchObject({ PORT: 4008, PROJECT_URL: 'http://localhost:4002', DESIGN_URL: 'http://localhost:4004' });
  expect(() => readConfig({})).toThrow();
});
