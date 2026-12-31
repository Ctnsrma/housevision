#!/usr/bin/env node
/**
 * Collaboration convergence (paper Table II: 100%; FR-COL-17, ADR-028), end to end on the demo stack.
 *
 * Four people edit one design at the same time, each through the browser's own EditSession (the class the web app
 * runs), fed live changes over the realtime WebSocket exactly as the browser is. Each round they move rooms (which
 * can collide: two people moving the same room) and add notes (which never do), as fast as a person clicks. When
 * the round ends and everything has been saved, every session must hold the server's head, revision and layout, and
 * every note whose save was acknowledged must still be there (no unrelated work lost).
 *
 *   node --import tsx tests/evaluation/convergence.ts [rounds=10] [--json file]    # env BASE, MAIL; CLIENTS, ROUND_S
 *
 * CONTROL=drop-live makes the first tab ignore live changes, as a broken client would: the run must then fail, which
 * shows that the check can see a session that has fallen behind.
 */
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Command, EvaluationContext, Layout } from '@housevision/design-engine';
import { EditSession, type Head } from '../../apps/web/src/features/edit-design/session.ts';
import { ApiError } from '../../apps/web/src/shared/api/errors.ts';
// @ts-expect-error plain ESM helpers without types
import { BASE, PASSWORD, ok, call, mailLink, signUp, sleep, until, log } from '../security/lib.mjs';
// @ts-expect-error plain ESM helpers without types
import { REQUIREMENTS } from '../load/seed.mjs';

const CLIENTS = Number(process.env.CLIENTS ?? 4);
const ROUND_S = Number(process.env.ROUND_S ?? 15);

interface Person { email: string; token: string; id: string; name: string }

async function setup() {
  log(`setting up: an Owner and ${CLIENTS - 1} architects on one design`);
  const owner: Person = await signUp('Convergence Owner');
  const t = owner.token;
  const P = (await ok('POST', '/v1/projects', { token: t, body: { name: 'Convergence', region: 'IN-PB-LDH' } })).id;
  await ok('POST', `/v1/projects/${P}/requirements`, { token: t, body: { document: REQUIREMENTS, complete: true } });
  await ok('PUT', `/v1/projects/${P}/site`, { token: t, body: { northDeg: 0, roadSides: ['front'] } });
  const run = await ok('POST', `/v1/projects/${P}/design-requests`, { token: t, body: { seed: 5 } });
  await until('designs', async () => (await ok('GET', `/v1/design-requests/${run.id}`, { token: t })).status === 'completed');
  const D = (await ok('GET', `/v1/projects/${P}/designs`, { token: t })).items[0].id;
  const people: Person[] = [owner];
  for (let i = 1; i < CLIENTS; i++) {
    const a: Person = await signUp(`Convergence Architect ${i}`, 'architect');
    await ok('POST', `/v1/projects/${P}/invitations`, { token: t, body: { email: a.email, role: 'architect' } });
    await ok('POST', `/v1/invitations/${await mailLink(a.email, /invitations\/accept\?token=([\w-]+)/)}/accept`, { token: a.token });
    people.push(a);
  }
  return { P, D, people };
}

/** Access tokens last five minutes; each round signs in afresh (well inside the 5-a-minute limit). */
async function signIn(p: Person) {
  p.token = (await ok('POST', '/v1/auth/login', { body: { email: p.email, password: PASSWORD } })).accessToken;
}

async function getDesign(D: string, token: string) {
  return ok('GET', `/v1/designs/${D}`, { token }) as Promise<{ head: Head; context: EvaluationContext }>;
}

/** One person's editing tab: an EditSession plus the live socket that feeds it. */
async function openTab(D: string, p: Person, dropLive = false) {
  const d = await getDesign(D, p.token);
  const acked: Command[] = [];
  let refused = 0, rebased = 0;
  const session = new EditSession(d.head, d.context, {
    send: async (baseRevision, command, clientId) => {
      const r = await call('POST', `/v1/designs/${D}/commands`, { token: p.token, body: { baseRevision, command, clientId } });
      if (r.status !== 200) {
        if (r.status === 409) refused++;
        throw new ApiError({ title: r.json?.title ?? 'error', status: r.status, detail: r.json?.detail });
      }
      if (r.json.rebased) rebased++;
      acked.push(...(command.type === 'batch' ? command.commands : [command]));
      return r.json;
    },
    reload: async () => (await getDesign(D, p.token)).head,
  });
  let lastFrame = Date.now();
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/realtime`);
  await new Promise<void>((resolve, reject) => {
    ws.onerror = () => reject(new Error('socket error'));
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token: p.token }));
    ws.onmessage = e => {
      const f = JSON.parse(String(e.data));
      if (f.type === 'ready') ws.send(JSON.stringify({ type: 'join', designId: D }));
      else if (f.type === 'joined') resolve();
      else if (f.type === 'change') { lastFrame = Date.now(); if (!dropLive) session.remote(f); }
    };
  });
  return { p, session, ws, acked, stats: () => ({ refused, rebased }), quietFor: () => Date.now() - lastFrame };
}

const rooms0 = (l: Layout) => l.floors[0].rooms.filter(r => r.type !== 'stair');

/** What a person does next: nudge a room (others may be nudging it too), or drop a note (nobody else's). */
function nextCommand(l: Layout, who: number): Command {
  if (Math.random() < 0.5) {
    const rs = rooms0(l), r = rs[Math.floor(Math.random() * Math.min(4, rs.length))]; // the first four rooms: collisions are likely
    const dx = Math.random() < 0.5 ? -0.5 : 0.5;
    return { type: 'moveRoom', roomId: r.id, x: r.x + dx, y: r.y };
  }
  return { type: 'addNote', floor: 0, note: { id: `n-${who}-${randomUUID().slice(0, 8)}`, x: 2 + Math.random() * 10, y: 2 + Math.random() * 10, text: `note from ${who}` } };
}

async function round(D: string, people: Person[], n: number) {
  for (const p of people) await signIn(p);
  const tabs = await Promise.all(people.map((p, i) => openTab(D, p, i === 0 && process.env.CONTROL === 'drop-live')));
  const end = Date.now() + ROUND_S * 1000;
  let executed = 0;
  await Promise.all(tabs.map(async (tab, who) => {
    while (Date.now() < end) {
      if (tab.session.execute(nextCommand(tab.session.getState().layout, who))) executed++;
      await sleep(300 + Math.random() * 600);
    }
  }));
  // Everything saved, then no live change for two seconds: the system is quiet.
  for (const tab of tabs) await tab.session.settled().catch(() => tab.session.flush());
  await until('quiet', async () => tabs.every(t => !t.session.pending && t.quietFor() > 2000), 60_000);
  const server = (await getDesign(D, people[0].token)).head;
  const same = tabs.map(t => { const s = t.session.getState(); return s.revision === server.revision && JSON.stringify(s.layout) === JSON.stringify(server.layout); });
  const notes = new Set(server.layout.floors.flatMap(f => f.notes ?? []).map(x => x.id));
  const ackedNotes = tabs.flatMap(t => t.acked.filter((c): c is Extract<Command, { type: 'addNote' }> => c.type === 'addNote').map(c => c.note.id));
  const lost = ackedNotes.filter(id => !notes.has(id));
  const stats = tabs.map(t => t.stats());
  for (const t of tabs) t.ws.close();
  const row = {
    round: n, clients: tabs.length, executed, revision: server.revision, converged: same.every(Boolean), sessionsMatching: same.filter(Boolean).length,
    ackedNotes: ackedNotes.length, lostNotes: lost.length, refused409: stats.reduce((a, s) => a + s.refused, 0), rebased: stats.reduce((a, s) => a + s.rebased, 0),
  };
  log(`  round ${n}: ${row.executed} edits, revision ${row.revision}, ${row.sessionsMatching}/${row.clients} sessions match the server, ${row.rebased} saves rebased, ${row.refused409} refused as conflicts, ${row.lostNotes}/${row.ackedNotes} acknowledged notes lost`);
  return row;
}

async function main() {
  const rounds = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 10);
  const jsonAt = process.argv.indexOf('--json');
  const { D, people } = await setup();
  const rows = [];
  for (let n = 1; n <= rounds; n++) rows.push(await round(D, people, n));
  const conv = rows.filter(r => r.converged).length;
  const summary = {
    rounds: rows.length, clients: CLIENTS, roundSeconds: ROUND_S, converged: conv, convergenceRate: conv / rows.length,
    edits: rows.reduce((a, r) => a + r.executed, 0), rebased: rows.reduce((a, r) => a + r.rebased, 0), refused409: rows.reduce((a, r) => a + r.refused409, 0),
    ackedNotes: rows.reduce((a, r) => a + r.ackedNotes, 0), lostNotes: rows.reduce((a, r) => a + r.lostNotes, 0),
  };
  log(`\nconverged in ${conv}/${rows.length} rounds (target 100%); ${summary.lostNotes} of ${summary.ackedNotes} acknowledged notes lost; ${summary.rebased} saves rebased onto others' changes, ${summary.refused409} refused as same-element conflicts`);
  if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], JSON.stringify({ at: new Date().toISOString(), summary, rows }, null, 1));
  process.exit(conv === rows.length && summary.lostNotes === 0 ? 0 : 1);
}

main().catch(e => { log('convergence eval failed:', e.stack); process.exit(2); });
