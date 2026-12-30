// Launch-day traffic (NFR-PERF-01/02, NFR-SCAL-01): up to 1,000 signed-in users browsing their projects and
// editing designs, held for 15 minutes. Env: VUS (1000), RAMP (5m), HOLD (15m). Needs seed.json with VUS sessions.
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { api, seed, session, pick, think } from './lib.js';

const VUS = Number(__ENV.VUS || 1000);
const conflicts = new Counter('edit_conflicts');

export const options = {
  scenarios: {
    launch: {
      executor: 'ramping-vus', startVUs: 0, gracefulRampDown: '30s',
      stages: [{ duration: __ENV.RAMP || '5m', target: VUS }, { duration: __ENV.HOLD || '15m', target: VUS }, { duration: '30s', target: 0 }],
    },
  },
  thresholds: {
    'http_req_duration{kind:read}': ['p(95)<300', 'p(99)<1000'],
    'http_req_duration{kind:write}': ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  if (seed.sessions.length < VUS) throw new Error(`seed.json has ${seed.sessions.length} sessions, VUS is ${VUS}: run "node tests/load/seed.mjs sessions" with SESSIONS=${VUS}`);
}

let me;
export default function () {
  me ??= session(seed.sessions[__VU - 1]);
  const acc = me.account;
  const ok = r => check(r, { 'status 2xx': x => x.status >= 200 && x.status < 300 });

  // What the dashboard and a project page ask for.
  ok(api(me, 'GET', '/v1/users/me', '/v1/users/me', 'read'));
  ok(api(me, 'GET', '/v1/notifications/unread-count', '/v1/notifications/unread-count', 'read'));
  ok(api(me, 'GET', '/v1/projects?limit=50', '/v1/projects', 'read'));
  const project = acc.projects[0];
  ok(api(me, 'GET', `/v1/projects/${project}/designs`, '/v1/projects/:id/designs', 'read'));
  sleep(think(1, 3));

  // Opening a design in the editor.
  const designId = pick(acc.designs);
  const d = api(me, 'GET', `/v1/designs/${designId}`, '/v1/designs/:id', 'read');
  ok(d);
  ok(api(me, 'GET', `/v1/projects/${project}/estimates/context?designId=${designId}`, '/v1/projects/:id/estimates/context', 'read'));

  // A quarter of visits make an edit: switch the roof finish. Others on the same account may have moved the head on.
  if (d.status === 200 && Math.random() < 0.25) {
    const head = d.json('head');
    const roofed = head.layout?.finishes?.roof;
    const r = api(me, 'POST', `/v1/designs/${designId}/commands`, '/v1/designs/:id/commands', 'write',
      { baseRevision: head.revision, command: { type: 'setFinish', surface: 'roof', material: roofed ? null : 'clay-roof-tile' } });
    if (r.status === 409) conflicts.add(1);
    else check(r, { 'edit applied': x => x.status >= 200 && x.status < 300 });
  }
  sleep(think(2, 5));
}
