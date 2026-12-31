import { describe, it, expect } from 'vitest';
import { z, loadConfig, baseConfigSchema, ConfigError, toProblem, notFound, fromZod, ProblemError } from '../src';

describe('loadConfig', () => {
  const schema = baseConfigSchema.extend({ DATABASE_URL: z.string().url() });
  it('parses and applies defaults/coercion', () => {
    const c = loadConfig(schema, { SERVICE_NAME: 'x', PORT: '4001', DATABASE_URL: 'postgres://h/db' });
    expect(c).toEqual({ NODE_ENV: 'development', SERVICE_NAME: 'x', PORT: 4001, LOG_LEVEL: 'info', DATABASE_URL: 'postgres://h/db' });
  });
  it('lists every problem at once', () => {
    try { loadConfig(schema, { PORT: 'abc' }); expect.fail('should throw'); }
    catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).issues.map(i => i.split(':')[0]).sort()).toEqual(['DATABASE_URL', 'PORT', 'SERVICE_NAME']);
    }
  });
  it('refuses a development-only secret in production, and only there (ADR-036)', () => {
    const env = { SERVICE_NAME: 'x', DATABASE_URL: 'postgres://hv:hv_dev_only@h/db' };
    expect(loadConfig(schema, env).DATABASE_URL).toContain('dev_only');
    try { loadConfig(schema, { ...env, NODE_ENV: 'production' }); expect.fail('should throw'); }
    catch (e) { expect((e as ConfigError).issues).toEqual(['DATABASE_URL: a development-only value is not allowed in production']); }
    expect(loadConfig(schema, { ...env, NODE_ENV: 'production', DATABASE_URL: 'postgres://hv:s3cret@h/db' }).NODE_ENV).toBe('production');
  });
});

describe('problem errors (RFC 7807)', () => {
  it('maps a ProblemError', () => {
    expect(toProblem(notFound('project 1 not found'), { correlationId: 'c' })).toEqual({
      type: 'https://housevision.dev/problems/not-found', title: 'Not found', status: 404, detail: 'project 1 not found', correlationId: 'c' });
  });
  it('hides details of unknown errors', () => {
    const p = toProblem(new Error('db password=secret at host'));
    expect(p).toEqual({ type: 'https://housevision.dev/problems/internal', title: 'Internal error', status: 500 });
  });
  it('converts zod errors to 422 with paths', () => {
    const r = z.object({ plot: z.object({ width: z.number().positive() }) }).safeParse({ plot: { width: -1 } });
    const e = fromZod(r.error!);
    expect(e).toBeInstanceOf(ProblemError);
    expect(e.toProblem()).toMatchObject({ status: 422, errors: [{ path: '/plot/width' }] });
  });
});
