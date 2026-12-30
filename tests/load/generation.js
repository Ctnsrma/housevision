// Generation burst (NFR-SCAL-03, NFR-PERF-07): JOBS users (200) each ask for designs on a different project at the
// same moment. Every job must be queued, not rejected, and finish; p95 from request to designs is the target.
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { api, seed, session } from './lib.js';

const JOBS = Number(__ENV.JOBS || 200);
const genSeconds = new Trend('gen_seconds');
const rejected = new Counter('gen_rejected');
const failed = new Counter('gen_failed');
const completed = new Counter('gen_completed');

export const options = {
  scenarios: { burst: { executor: 'per-vu-iterations', vus: JOBS, iterations: 1, maxDuration: __ENV.MAX || '20m' } },
  thresholds: {
    gen_seconds: ['p(95)<60'],
    gen_rejected: ['count==0'],
    gen_failed: ['count==0'],
    gen_completed: [`count==${JOBS}`],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const projects = seed.accounts.length * seed.accounts[0].projects.length;
  if (JOBS > projects || seed.sessions.length < JOBS) throw new Error(`${JOBS} jobs need ${JOBS} projects (seed has ${projects}) and sessions (${seed.sessions.length})`);
}

export default function () {
  // Session i belongs to account i % n, so VU v takes the next project of its account that no other VU has.
  const i = __VU - 1, n = seed.accounts.length;
  const me = session(seed.sessions[i]);
  const project = me.account.projects[(Math.floor(i / n) + 1) % me.account.projects.length];
  me.token(); // sign in before the clock starts

  const t0 = Date.now();
  const r = api(me, 'POST', `/v1/projects/${project}/design-requests`, '/v1/projects/:id/design-requests', 'write', { seed: __VU });
  if (!check(r, { 'queued (202)': x => x.status === 202 })) { rejected.add(1); console.warn(`rejected ${r.status} ${r.body}`); return; }
  const id = r.json('id');

  for (;;) {
    sleep(2);
    const s = api(me, 'GET', `/v1/design-requests/${id}`, '/v1/design-requests/:id', 'poll');
    if (s.status !== 200) continue;
    const status = s.json('status');
    if (status === 'queued') continue;
    genSeconds.add((Date.now() - t0) / 1000);
    if (status === 'completed') completed.add(1);
    else { failed.add(1); console.warn(`run ${id} ended ${status}: ${s.json('failureReason')}`); }
    return;
  }
}
