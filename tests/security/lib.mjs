// Shared by the security probes (ADR-036): HTTP paced under the gateway's per-user limit, Mailpit links, sign-up.
import { randomUUID } from 'node:crypto';

export const BASE = process.env.BASE ?? 'http://localhost:18080';
export const MAIL = process.env.MAIL ?? 'http://localhost:18025';
export const PASSWORD = 'brick-and-mortar-2026';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const log = (...a) => process.stdout.write(a.join(' ') + '\n');

// ---------------------------------------------------------------------------------------------------------------
// HTTP, kept under the gateway's 100 requests a minute per user.

let last = 0;
export async function call(method, p, { token, body } = {}) {
  const wait = last + 650 - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const headers = { 'idempotency-key': randomUUID() };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 429) { await sleep(Number(r.headers.get('retry-after') ?? 10) * 1000); return call(method, p, { token, body }); }
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
export async function ok(method, p, opts, expect = [200, 201, 202, 204]) {
  const r = await call(method, p, opts);
  if (!expect.includes(r.status)) throw new Error(`setup ${method} ${p}: ${r.status} ${r.text.slice(0, 300)}`);
  return r.json;
}

export async function mailLink(to, pattern) {
  for (let i = 0; i < 120; i++) {
    const found = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
    for (const m of found.messages ?? []) {
      const text = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).Text;
      const hit = pattern.exec(text);
      if (hit) return hit[1];
    }
    await sleep(500);
  }
  throw new Error(`no email to ${to} matching ${pattern}`);
}

export async function signUp(name, accountType = 'homeowner') {
  const email = `idor-${randomUUID().slice(0, 8)}@example.test`;
  await ok('POST', '/v1/auth/register', { body: { name, email, password: PASSWORD, accountType, acceptTerms: true } });
  await ok('POST', '/v1/auth/verify-email', { body: { token: await mailLink(email, /verify-email\?token=([\w-]+)/) } });
  const { accessToken } = await ok('POST', '/v1/auth/login', { body: { email, password: PASSWORD } });
  const me = await ok('GET', '/v1/users/me', { token: accessToken });
  return { email, token: accessToken, id: me.id, name };
}

export async function until(what, fn, ms = 180_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(2000)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
}
