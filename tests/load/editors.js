// Twenty people editing one design together (NFR-SCAL-04, NFR-PERF-08). Each is connected to /realtime and joined to
// the design; each edits its own room's floor finish every few seconds through the commands API (so edits rebase, as
// they do when people work on different rooms), and every other editor's socket times how long the change took to arrive. Env: EDITORS (20), DURATION (5m). Needs seed.json editorSessions (all on account 0).
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { WebSocket } from 'k6/experimental/websockets';
import { setTimeout, setInterval, clearInterval } from 'k6/timers';
import { BASE, seed, session, uuid } from './lib.js';

const EDITORS = Number(__ENV.EDITORS || 20);
const DURATION_S = parseDuration(__ENV.DURATION || '5m');
const changeMs = new Trend('rt_change_ms', true);
const received = new Counter('rt_changes_received');
const conflicts = new Counter('edit_conflicts');
const applied = new Counter('edits_applied');

export const options = {
  scenarios: { room: { executor: 'per-vu-iterations', vus: EDITORS, iterations: 1, maxDuration: `${DURATION_S + 60}s` } },
  thresholds: {
    rt_change_ms: ['p(95)<500'],
    'http_req_duration{kind:write}': ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    rt_changes_received: ['count>0'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function parseDuration(s) { const m = /^(\d+)(s|m)$/.exec(s); return m ? Number(m[1]) * (m[2] === 'm' ? 60 : 1) : Number(s); }

export function setup() {
  if (seed.editorSessions.length < EDITORS) throw new Error(`seed.json has ${seed.editorSessions.length} editor sessions, EDITORS is ${EDITORS}`);
}

export default function () {
  const me = session(seed.editorSessions[__VU - 1]);
  const designId = me.account.designs[0];
  const tab = `vu${__VU}x${Math.random().toString(36).slice(2, 8)}`; // letters and digits only: "_" separates the send time
  let revision = 0, roomId = null, tiled = false, ready = false;
  const started = Date.now();

  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/realtime`);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token: me.token() }));
  ws.onerror = e => console.warn(`VU ${__VU} socket error: ${e.error}`);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'ready') ws.send(JSON.stringify({ type: 'join', designId }));
    else if (m.type === 'joined') {
      const h = head(me, designId);
      const rooms = (h.layout?.floors ?? []).flatMap(f => f.rooms);
      const room = rooms[(__VU - 1) % rooms.length];
      revision = h.revision; roomId = room?.id ?? null; tiled = Boolean(room?.floorFinish); ready = roomId !== null;
    }
    else if (m.type === 'change' && m.designId === designId) {
      revision = Math.max(revision, m.revision);
      if (m.command.type === 'setFinish' && m.command.roomId === roomId) tiled = m.command.material !== null;
      // clientId is "<sender tab>_<sent at ms>": the senders are in this same k6 process, so the clocks agree.
      const [from, at] = String(m.clientId ?? '').split('_');
      if (from && from !== tab && at) { changeMs.add(Date.now() - Number(at)); received.add(1); }
    }
  };

  // Keep the socket's sign-in fresh: the gateway closes a socket whose access token has run out (4401). Each re-auth
  // sends a token good for longer than the interval, refreshing first when needed.
  const reauth = setInterval(() => ws.send(JSON.stringify({ type: 'auth', token: me.token(150_000) })), 120_000);

  const edit = () => {
    if (Date.now() - started > DURATION_S * 1000) { clearInterval(reauth); ws.close(); return; }
    if (ready) {
      const clientId = `${tab}_${Date.now()}`;
      const r = http.post(`${BASE}/v1/designs/${designId}/commands`,
        JSON.stringify({ baseRevision: revision, clientId, command: { type: 'setFinish', surface: 'floor', roomId, material: tiled ? null : 'vitrified-tile' } }),
        { headers: { authorization: `Bearer ${me.token()}`, 'content-type': 'application/json', 'idempotency-key': uuid() }, tags: { kind: 'write', name: 'POST /v1/designs/:id/commands' } });
      if (r.status === 409) { conflicts.add(1); revision = head(me, designId).revision; }
      else if (check(r, { 'edit applied': x => x.status >= 200 && x.status < 300 })) { applied.add(1); tiled = !tiled; revision = Math.max(revision, r.json('revision')); }
    }
    setTimeout(edit, 2000 + Math.random() * 4000);
  };
  setTimeout(edit, 1000 + Math.random() * 2000);
}

function head(me, designId) {
  const r = http.get(`${BASE}/v1/designs/${designId}`, { headers: { authorization: `Bearer ${me.token()}` }, tags: { kind: 'read', name: 'GET /v1/designs/:id' } });
  return r.status === 200 ? r.json('head') : { revision: 0 };
}
