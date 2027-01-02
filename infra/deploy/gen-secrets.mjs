#!/usr/bin/env node
// Writes infra/deploy/prod.env: every password and key the production stack needs, fresh and random (ADR-039).
//
//   node infra/deploy/gen-secrets.mjs <domain> [acme-email] [--out <file>]
//
// The file is the stack's secret store on the VM: readable by its owner only (mode 600), never committed
// (.gitignore), and backed up separately from the data. Losing it loses the two-factor key, which seals every
// two-factor secret, and the JWT key. An existing file is never overwritten.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const hex = n => randomBytes(n).toString('hex');   // hex: safe inside connection URLs without escaping

/** The file's contents for a domain. Pure, apart from the random values. */
export function secretsFile(domain, email = '') {
  if (!/^(localhost|([a-z0-9-]+\.)+[a-z]{2,})$/i.test(domain)) throw new Error(`not a domain name: ${domain}`);
  // Let's Encrypt writes to this address about expiring certificates; localhost uses Caddy's own authority instead.
  if (domain !== 'localhost' && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw new Error('an e-mail address for Let\'s Encrypt is needed with a real domain');
  const jwt = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).trim();
  const values = {
    HV_DOMAIN: domain,
    HV_ACME_EMAIL: email,
    HV_TAG: 'latest',
    HV_PG_PASSWORD: hex(24),
    HV_MONGO_PASSWORD: hex(24),
    HV_REDIS_PASSWORD: hex(24),
    HV_AMQP_PASSWORD: hex(24),
    HV_JWT_PRIVATE_KEY: jwt,
    HV_TWO_FACTOR_KEY: randomBytes(32).toString('base64'),
    HV_WEBHOOK_SECRET: hex(32),
    HV_LINK_SECRET: hex(32),
    HV_UNSUBSCRIBE_SECRET: hex(32),
    HV_GRAFANA_PASSWORD: hex(16),
    HV_BACKUP_PASSPHRASE: hex(32),
    HV_SMTP_URL: 'smtp://mailpit:1025',
    HV_AI_PROVIDER: 'offline',
    ANTHROPIC_API_KEY: '',
  };
  const quote = v => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
  return [
    `# HouseVision production secrets for ${domain}, generated ${new Date().toISOString()} (ADR-039).`,
    '# Keep this file readable by its owner only, and a copy somewhere safe away from the VM. Never commit it.',
    '# HV_SMTP_URL: smtp://user:password@relay:587 once there is a relay; until then mail stays in Mailpit.',
    '# HV_AI_PROVIDER: claude together with ANTHROPIC_API_KEY to use Claude; offline needs no key.',
    ...Object.entries(values).map(([k, v]) => `${k}=${quote(v)}`),
    '',
  ].join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args.splice(outAt, 2)[1] : fileURLToPath(new URL('./prod.env', import.meta.url));
  const [domain, email = ''] = args;
  if (!domain) { console.error('usage: node infra/deploy/gen-secrets.mjs <domain> [acme-email] [--out <file>]'); process.exit(2); }
  try { secretsFile(domain, email); } catch (e) { console.error(e.message); process.exit(2); }
  if (existsSync(out)) { console.error(`${out} exists; not overwriting it (its keys protect existing data)`); process.exit(1); }
  writeFileSync(out, secretsFile(domain, email), { mode: 0o600, flag: 'wx' });
  console.log(`wrote ${out} (mode 600). Copy it somewhere safe: without it, two-factor secrets cannot be opened.`);
}
