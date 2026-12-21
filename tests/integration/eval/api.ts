/**
 * API and generation timings on a running stack (NFR-PERF-01, 02, 07), through the gateway.
 * Run: npm run eval:api -w @housevision/integration-tests  (GATEWAY, MAILPIT; defaults are the infra/demo.env ports)
 * Four users in parallel, each kept under the 100 requests/min limit. This is light load, not a load test.
 */
const G = process.env.GATEWAY ?? 'http://localhost:14000', M = process.env.MAILPIT ?? 'http://localhost:18025';
const USERS = 4, READS = 9, WRITES = 10, RUNS = 2; // READS rounds of 5 endpoints; WRITES rounds of 2
const read: number[] = [], write: number[] = [], gen: number[] = [];

const document = {
  unit: 'ft', plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
  rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [] },
  style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'], vastu: true,
};

async function call(method: string, path: string, token?: string, body?: unknown, into?: number[]) {
  const t = performance.now();
  const r = await fetch(G + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: {
    ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), 'idempotency-key': crypto.randomUUID() } });
  const text = await r.text();
  into?.push(performance.now() - t);
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function user() {
  const email = `eval-${crypto.randomUUID().slice(0, 8)}@example.test`, password = 'brick-and-mortar-2026';
  await call('POST', '/v1/auth/register', undefined, { name: 'Eval', email, password, accountType: 'homeowner', acceptTerms: true });
  let text = '';
  for (let i = 0; i < 40 && !text; i++) {
    await sleep(250);
    const found = await (await fetch(`${M}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json() as any;
    if (found.messages?.[0]) text = ((await (await fetch(`${M}/api/v1/message/${found.messages[0].ID}`)).json()) as any).Text;
  }
  await call('POST', '/v1/auth/verify-email', undefined, { token: /token=([\w-]+)/.exec(text)![1] });
  const at = (await call('POST', '/v1/auth/login', undefined, { email, password })).accessToken as string;
  const P = `/v1/projects/${(await call('POST', '/v1/projects', at, { name: 'Eval', region: 'IN-PB-LDH' })).id}`;
  for (let i = 0; i < WRITES; i++) {
    await call('POST', `${P}/requirements`, at, { document, complete: true }, write);
    await call('PUT', `${P}/site`, at, { northDeg: i, roadSides: ['front'] }, write);
  }
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    let run = await call('POST', `${P}/design-requests`, at, {});
    while (run.status === 'queued') { await sleep(300); run = await call('GET', `/v1/design-requests/${run.id}`, at); }
    if (run.status !== 'completed') throw new Error(`generation ${run.status}`);
    gen.push(performance.now() - t);
  }
  const design = (await call('GET', `${P}/designs`, at)).items[0].id;
  for (let i = 0; i < READS; i++)
    for (const p of ['/v1/projects', P, `${P}/requirements/latest`, `${P}/designs`, `/v1/designs/${design}`]) await call('GET', p, at, undefined, read);
}

await Promise.all(Array.from({ length: USERS }, user));
const q = (xs: number[], p: number) => Math.round([...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(p * xs.length) - 1)]);
console.log('| What | Samples | p50 ms | p95 ms | p99 ms | Max ms |\n|---|---|---|---|---|---|');
for (const [n, xs] of [['Reads', read], ['Writes', write], ['Generation, request to stored result', gen]] as const) console.log(`| ${n} | ${xs.length} | ${q(xs, .5)} | ${q(xs, .95)} | ${q(xs, .99)} | ${q(xs, 1)} |`);
export {};
