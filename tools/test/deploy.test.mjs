// The production compose override (ADR-039): what Compose actually renders from it, with a generated prod.env.
// A service added to infra/docker-compose.yml and forgotten in the override shows up here as a leak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { secretsFile } from '../../infra/deploy/gen-secrets.mjs';

const root = new URL('../../', import.meta.url);
const here = p => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const hasDocker = (() => { try { execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('gen-secrets: every value fresh, a real Ed25519 key, a 32-byte two-factor key, refuses bad input', () => {
  const a = secretsFile('house.example.org', 'ops@example.org'), b = secretsFile('house.example.org', 'ops@example.org');
  const val = (f, k) => f.match(new RegExp(`^${k}="(.*)"$`, 'm'))[1];
  for (const k of ['HV_PG_PASSWORD', 'HV_MONGO_PASSWORD', 'HV_REDIS_PASSWORD', 'HV_AMQP_PASSWORD', 'HV_WEBHOOK_SECRET', 'HV_LINK_SECRET', 'HV_UNSUBSCRIBE_SECRET', 'HV_BACKUP_PASSPHRASE', 'HV_TWO_FACTOR_KEY']) {
    assert.notEqual(val(a, k), val(b, k), k);
    assert.ok(val(a, k).length >= 32, k);
  }
  assert.match(val(a, 'HV_JWT_PRIVATE_KEY'), /^-----BEGIN PRIVATE KEY-----\\n.+\\n-----END PRIVATE KEY-----$/);
  assert.equal(Buffer.from(val(a, 'HV_TWO_FACTOR_KEY'), 'base64').length, 32);
  assert.doesNotMatch(a, /dev_only/);
  assert.throws(() => secretsFile('house.example.org'), /e-mail/);
  assert.throws(() => secretsFile('not a domain; rm -rf', 'a@b.org'), /not a domain/);
  assert.doesNotThrow(() => secretsFile('localhost'));
});

test('production compose: no development secret, every store authenticated, only Caddy public', { skip: !hasDocker && 'no docker' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'hv-prod-'));
  try {
    const env = join(dir, 'prod.env');
    writeFileSync(env, secretsFile('house.example.org', 'ops@example.org'));
    const json = execFileSync('docker', ['compose', '-p', 'hv-check', '--env-file', env, '-f', here('infra/docker-compose.yml'),
      '-f', here('infra/deploy/docker-compose.prod.yml'), '--profile', 'services', '--profile', 'observability', 'config', '--format', 'json'], { encoding: 'utf8' });
    const { services } = JSON.parse(json);
    const problems = [];
    for (const [name, s] of Object.entries(services)) {
      const envs = s.environment ?? {};
      for (const [k, v] of Object.entries(envs)) {
        const text = String(v);
        if (/dev_only/.test(text)) problems.push(`${name} ${k}: development secret`);
        if (/^(redis|mongodb|amqp|postgres):\/\/[^@]*$/.test(text)) problems.push(`${name} ${k}: no credentials in ${text}`);
        if (/localhost/.test(text)) problems.push(`${name} ${k}: points at localhost`);
      }
      // Every application image runs in production mode (ai-svc is Python and web is nginx: neither reads it).
      if (String(s.image ?? '').startsWith('housevision/') && !['housevision/ai-svc', 'housevision/web'].some(i => s.image.startsWith(i + ':'))
        && envs.NODE_ENV !== 'production') problems.push(`${name}: NODE_ENV is ${envs.NODE_ENV}`);
      for (const p of s.ports ?? []) {
        if (name !== 'caddy' && p.host_ip !== '127.0.0.1') problems.push(`${name}: port ${p.published} published to the world`);
      }
    }
    assert.equal(services['api-gateway'].environment.TRUST_PROXY, 'true');
    assert.deepEqual(problems, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
