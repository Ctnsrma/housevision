#!/usr/bin/env node
// Test data for the load tests (ADR-035), through the public API as a browser would, into tests/load/.data/seed.json.
//
//   node tests/load/seed.mjs accounts   # once per stack: accounts, 3 projects each with requirements, designs for the first
//   node tests/load/seed.mjs sessions   # before every run: one fresh session per simulated user (refresh tokens rotate)
//
// Env: BASE (http://localhost:18080, the web app's nginx), MAIL (Mailpit API, http://localhost:18025), ACCOUNTS (70),
// SESSIONS (1000), EDITOR_SESSIONS (20, all on account 0, for the editors scenario), CONCURRENCY (8).
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE ?? 'http://localhost:18080';
const MAIL = process.env.MAIL ?? 'http://localhost:18025';
const ACCOUNTS = Number(process.env.ACCOUNTS ?? 70);
const SESSIONS = Number(process.env.SESSIONS ?? 1000);
const EDITOR_SESSIONS = Number(process.env.EDITOR_SESSIONS ?? 20);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 8);
const PROJECTS = 3; // the Free plan's active-project limit
const PASSWORD = 'brick-and-mortar-2026';
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.data', 'seed.json');

// The same requirements as the integration test: a 30x50 ft plot, two floors, three bedrooms.
export const REQUIREMENTS = {
  unit: 'ft', plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false,
  constructionType: 'rcc_frame', style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'], vastu: true,
  rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [] },
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => process.stdout.write(a.join(' ') + '\n');

async function call(method, p, { token, body } = {}) {
  const headers = { 'idempotency-key': randomUUID() };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }).catch(e => e);
    if (r instanceof Error || r.status >= 500) {
      if (attempt >= 4) throw new Error(`${method} ${p}: ${r instanceof Error ? r.message : r.status}`);
      await sleep(500 * attempt);
      continue;
    }
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }
}

/** Run fn over items, at most n at a time. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

async function verificationToken(email) {
  for (let i = 0; i < 120; i++) {
    const found = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const m = found.messages?.[0];
    if (m) {
      const text = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).Text;
      return /verify-email\?token=([\w-]+)/.exec(text)[1];
    }
    await sleep(500);
  }
  throw new Error(`no verification email for ${email}`);
}

const login = async email => call('POST', '/v1/auth/login', { body: { email, password: PASSWORD } });

async function account(i) {
  const email = `load-${i}-${randomUUID().slice(0, 6)}@example.test`;
  await call('POST', '/v1/auth/register', { body: { name: `Load User ${i}`, email, password: PASSWORD, accountType: 'homeowner', acceptTerms: true } });
  await call('POST', '/v1/auth/verify-email', { body: { token: await verificationToken(email) } });
  const { accessToken: token } = await login(email);
  const projects = [];
  for (let p = 0; p < PROJECTS; p++) {
    const { id } = await call('POST', '/v1/projects', { token, body: { name: `Load ${i}.${p}`, region: 'IN-PB-LDH' } });
    await call('POST', `/v1/projects/${id}/requirements`, { token, body: { document: REQUIREMENTS, complete: true } });
    await call('PUT', `/v1/projects/${id}/site`, { token, body: { northDeg: 0, roadSides: ['front'] } });
    projects.push(id);
  }
  const run = await call('POST', `/v1/projects/${projects[0]}/design-requests`, { token, body: { seed: i + 1 } });
  return { email, projects, run: run.id, token };
}

async function designs(a) {
  for (const end = Date.now() + 15 * 60_000; Date.now() < end; await sleep(2000)) {
    const run = await call('GET', `/v1/design-requests/${a.run}`, { token: a.token });
    if (run.status === 'queued') continue;
    if (run.status !== 'completed') throw new Error(`generation for ${a.email} ended ${run.status}: ${run.failureReason}`);
    const list = await call('GET', `/v1/projects/${a.projects[0]}/designs`, { token: a.token });
    return list.items.map(d => d.id);
  }
  throw new Error(`generation for ${a.email} did not finish in 15 minutes`);
}

async function seedAccounts() {
  const t0 = Date.now();
  log(`creating ${ACCOUNTS} accounts with ${PROJECTS} projects each at ${BASE}`);
  const made = await pool([...Array(ACCOUNTS).keys()], CONCURRENCY, async i => {
    const a = await account(i);
    if ((i + 1) % 10 === 0) log(`  ${i + 1} accounts`);
    return a;
  });
  log(`waiting for ${ACCOUNTS} generation runs`);
  const ids = await pool(made, 16, designs);
  const accounts = made.map((a, i) => ({ email: a.email, projects: a.projects, designs: ids[i] }));
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify({ base: BASE, password: PASSWORD, accounts, sessions: [], editorSessions: [] }, null, 1));
  log(`done in ${Math.round((Date.now() - t0) / 1000)} s: ${FILE}`);
}

async function seedSessions() {
  if (!existsSync(FILE)) throw new Error(`run "node tests/load/seed.mjs accounts" first (${FILE} is missing)`);
  const data = JSON.parse(readFileSync(FILE, 'utf8'));
  const t0 = Date.now();
  const n = data.accounts.length;
  const one = async a => ({ a, refreshToken: (await login(data.accounts[a].email)).refreshToken });
  log(`signing in ${SESSIONS} sessions over ${n} accounts, and ${EDITOR_SESSIONS} editor sessions on account 0`);
  data.sessions = await pool([...Array(SESSIONS).keys()].map(i => i % n), CONCURRENCY, one);
  data.editorSessions = await pool(Array(EDITOR_SESSIONS).fill(0), CONCURRENCY, one);
  writeFileSync(FILE, JSON.stringify(data, null, 1));
  log(`done in ${Math.round((Date.now() - t0) / 1000)} s`);
}

if (process.argv[1]?.endsWith('seed.mjs')) {
  const what = process.argv[2];
  const job = what === 'accounts' ? seedAccounts : what === 'sessions' ? seedSessions : null;
  if (!job) { log('usage: node tests/load/seed.mjs accounts|sessions'); process.exit(2); }
  job().catch(e => { log('seed failed:', e.message); process.exit(1); });
}
