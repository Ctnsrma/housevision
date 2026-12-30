// Shared by the k6 scenarios (ADR-035). Runs inside k6, not Node.
import http from 'k6/http';

export const BASE = __ENV.BASE || 'http://web:8080';
export const seed = JSON.parse(open('./.data/seed.json'));

// A 409 is the right answer to an edit based on an old revision; it is counted apart, not as a failure.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 409));

/**
 * One signed-in browser per simulated user: its own session from seed.json (refresh tokens rotate and are single use,
 * so sessions are never shared), refreshed a minute before the 5-minute access token runs out.
 */
export function session(s) {
  let refreshToken = s.refreshToken, accessToken = null, until = 0;
  return {
    account: seed.accounts[s.a],
    /** An access token valid for at least minValidMs more (beyond the minute of margin). */
    token(minValidMs = 0) {
      if (Date.now() + minValidMs < until) return accessToken;
      const r = http.post(`${BASE}/v1/auth/refresh`, JSON.stringify({ refreshToken }),
        { headers: { 'content-type': 'application/json' }, tags: { kind: 'auth', name: 'POST /v1/auth/refresh' } });
      if (r.status !== 200) throw new Error(`refresh failed: ${r.status} ${r.body}`);
      const b = r.json();
      ({ accessToken, refreshToken } = b);
      until = Date.now() + Math.max(30, (b.expiresIn ?? 300) - 60) * 1000;
      return accessToken;
    },
  };
}

let n = 0;
export const uuid = () => `${Date.now().toString(16)}-${__VU}-${n++}-${Math.random().toString(16).slice(2, 10)}`;

/** A request tagged with its kind (read, write, auth) and a route name, so thresholds and the summary group by route. */
export function api(sess, method, path, name, kind, body) {
  const headers = { authorization: `Bearer ${sess.token()}` };
  if (body !== undefined) { headers['content-type'] = 'application/json'; headers['idempotency-key'] = uuid(); }
  return http.request(method, BASE + path, body === undefined ? null : JSON.stringify(body), { headers, tags: { kind, name: `${method} ${name}` } });
}

export const pick = list => list[Math.floor(Math.random() * list.length)];
export const think = (min, max) => min + Math.random() * (max - min);
