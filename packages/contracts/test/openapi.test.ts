import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parse } from 'yaml';
import { OPENAPI_DIR, SCHEMAS_DIR } from '../src';

const docs = Object.fromEntries(readdirSync(OPENAPI_DIR).filter(f => f.endsWith('.yaml'))
  .map(f => [f, parse(readFileSync(OPENAPI_DIR + f, 'utf8'))]));

function refs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach(n => refs(n, out));
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) { if (k === '$ref') out.push(v as string); else refs(v, out); }
  return out;
}
const resolve = (doc: any, pointer: string) => pointer.split('/').slice(1).reduce((n, p) => n?.[p], doc);

describe('openapi stubs', () => {
  const services = Object.keys(docs).filter(f => f !== 'common.yaml');
  it('has a contract for every service that is running', () => {
    expect(services.sort()).toEqual(['admin-bff.yaml', 'ai-svc.yaml', 'billing-svc.yaml', 'collab-svc.yaml', 'design-svc.yaml', 'estimation-svc.yaml', 'export-worker.yaml', 'identity-svc.yaml', 'notification-svc.yaml', 'project-svc.yaml', 'site-svc.yaml']);
  });
  it.each(services)('%s is OpenAPI 3.1, API paths under /v1, /healthz at root', f => {
    expect(docs[f].openapi).toBe('3.1.0');
    expect(docs[f].servers[0].url).toBe('/');
    expect(docs[f].paths['/healthz'].get).toBeDefined();
    for (const p of Object.keys(docs[f].paths)) expect(p === '/healthz' || p.startsWith('/.well-known/') || p.startsWith('/v1/'), p).toBe(true);
  });
  it.each(Object.keys(docs))('%s: every $ref resolves', f => {
    for (const ref of refs(docs[f])) {
      const [file, pointer] = ref.split('#');
      if (file.startsWith('../schemas/')) { expect(existsSync(SCHEMAS_DIR + file.slice('../schemas/'.length)), ref).toBe(true); continue; }
      expect(resolve(file ? docs[file] : docs[f], pointer), ref).toBeDefined();
    }
  });
});
