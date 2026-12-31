#!/usr/bin/env node
// Role-matrix probe (ADR-036, NFR-SEC-14): docs/requirements/ROLES.md Matrices 1 and 2 against the running stack. An
// Owner invites one member per project role; each member then tries every action that has an API. A ❌ cell must be
// refused (403/404) and a ✅ cell must not be, which also proves the probe's path is right. Owner-only actions that
// would end the run (archive, delete, transfer, remove, approve) are checked for the members only; project-svc's and
// collab-svc's own tests cover the Owner doing them.
//
//   node tests/security/roles.mjs     # against the demo stack; env BASE, MAIL as for idor.mjs
import { randomUUID } from 'node:crypto';
import { REQUIREMENTS } from '../load/seed.mjs';
import { call, ok, mailLink, signUp, until, log } from './lib.mjs';

const ROLES = ['owner', 'architect', 'designer', 'technician', 'viewer'];
const ALL = ROLES;
const MEMBERS_ONLY = ['architect', 'designer', 'technician', 'viewer'];

async function build() {
  log('setting up: an Owner on the Pro plan and one member per project role');
  const owner = await signUp('Matrix Owner');
  const t = owner.token;
  // Pro, so a refused PDF export is the role's doing and not the Free plan's.
  const paid = await ok('POST', '/v1/billing/checkout', { token: t, body: { planId: 'pro', period: 'monthly' } });
  await ok('POST', `/v1/billing/sandbox/orders/${paid.checkoutUrl.replace(/\/+$/, '').split('/').pop().split('?')[0]}/pay`, { token: t, body: { outcome: 'success' } });
  await until('the Pro plan', async () => (await ok('GET', '/v1/billing/me', { token: t })).plan?.id === 'pro' || (await ok('GET', '/v1/billing/me', { token: t })).planId === 'pro', 60_000);

  const name = `Matrix ${randomUUID().slice(0, 6)}`;
  const P = (await ok('POST', '/v1/projects', { token: t, body: { name, region: 'IN-PB-LDH' } })).id;
  await ok('POST', `/v1/projects/${P}/requirements`, { token: t, body: { document: REQUIREMENTS, complete: true } });
  await ok('PUT', `/v1/projects/${P}/site`, { token: t, body: { northDeg: 0, roadSides: ['front'] } });
  const run = await ok('POST', `/v1/projects/${P}/design-requests`, { token: t, body: { seed: 11 } });
  await until('designs', async () => (await ok('GET', `/v1/design-requests/${run.id}`, { token: t })).status === 'completed');
  const D = (await ok('GET', `/v1/projects/${P}/designs`, { token: t })).items[0].id;
  await ok('PUT', `/v1/projects/${P}/selected-design`, { token: t, body: { designId: D } });
  const V = (await ok('POST', `/v1/designs/${D}/versions`, { token: t, body: { label: 'Base' } })).id;
  const E = (await ok('POST', `/v1/projects/${P}/estimates`, { token: t, body: { designId: D, versionId: V } })).id;
  const item = (await ok('GET', `/v1/projects/${P}/estimates/context?designId=${D}`, { token: t })).catalog.items[0].id;
  const T = (await ok('POST', `/v1/projects/${P}/threads`, { token: t, body: { designId: D, anchor: { floor: 0, x: 1, y: 1 }, body: 'Owner thread' } })).id;
  const R = (await ok('POST', `/v1/projects/${P}/reviews`, { token: t, body: { designId: D, versionId: V, reviewers: [] } })).id;

  const users = { owner };
  for (const [role, accountType] of [['architect', 'architect'], ['designer', 'designer'], ['technician', 'technician'], ['viewer', 'homeowner']]) {
    const u = await signUp(`Matrix ${role}`, accountType);
    await ok('POST', `/v1/projects/${P}/invitations`, { token: t, body: { email: u.email, role } });
    await ok('POST', `/v1/invitations/${await mailLink(u.email, /invitations\/accept\?token=([\w-]+)/)}/accept`, { token: u.token });
    users[role] = u;
  }
  // Someone for the members to try removing: removing yourself is leaving, which every member may do.
  const target = await signUp('Matrix target');
  await ok('POST', `/v1/projects/${P}/invitations`, { token: t, body: { email: target.email, role: 'viewer' } });
  await ok('POST', `/v1/invitations/${await mailLink(target.email, /invitations\/accept\?token=([\w-]+)/)}/accept`, { token: target.token });
  users.target = target;
  return { users, name, P, D, V, E, item, T, R };
}

/** The current head, so each edit is made on the latest revision and is judged on its layer alone. */
async function headOf(w) { return (await ok('GET', `/v1/designs/${w.D}`, { token: w.users.owner.token })).head; }
const roomOf = (h, type) => h.layout.floors[0].rooms.find(r => r.type === type) ?? h.layout.floors[0].rooms[0];
const edit = (command) => async (w) => {
  const h = await headOf(w);
  return ['POST', `/v1/designs/${w.D}/commands`, { baseRevision: h.revision, command: typeof command === 'function' ? command(h) : command }];
};
const item = (kind, roomType) => edit(h => { const r = roomOf(h, roomType); return { type: 'addItem', floor: 0, item: { id: randomUUID(), kind, x: r.x + 1, y: r.y + 1, rotation: 0 } }; });

/**
 * [ROLES.md action, who may, request]. "who may" lists the roles with ✅ or 🔶 whose condition this request meets;
 * skip lists roles not tried for the reason given in the header.
 */
function matrix(w) {
  const P = w.P;
  return [
    // First, while the review is open: any edit below supersedes it.
    ['Approve a review they are not a reviewer of (condition 7)', [], () => ['POST', `/v1/reviews/${w.R}/decisions`, { decision: 'approve' }], { skip: ['owner'] }],
    // 2.1 Project & Members
    ['View project', ALL, () => ['GET', `/v1/projects/${P}`]],
    ['Edit project details', ['owner'], () => ['PATCH', `/v1/projects/${P}`, { name: w.name }]],
    ['Archive project', [], () => ['POST', `/v1/projects/${P}/archive`], { skip: ['owner'] }],
    ['Delete project', [], () => ['DELETE', `/v1/projects/${P}`, { confirmName: w.name }], { skip: ['owner'] }],
    ['Transfer ownership', [], () => ['POST', `/v1/projects/${P}/ownership-transfer`, { userId: w.users.architect.id }], { skip: ['owner'] }],
    ['View activity history', ALL, () => ['GET', `/v1/projects/${P}/activity`]],
    ['View member list', ALL, () => ['GET', `/v1/projects/${P}/members`]],
    ['Invite members', ['owner'], () => ['POST', `/v1/projects/${P}/invitations`, { email: `matrix-${randomUUID().slice(0, 6)}@example.test`, role: 'viewer' }]],
    ['Change member roles', [], () => ['PATCH', `/v1/projects/${P}/members/${w.users.technician.id}`, { role: 'technician' }], { skip: ['owner'] }],
    ['Remove members', [], () => ['DELETE', `/v1/projects/${P}/members/${w.users.target.id}`], { skip: ['owner'] }],
    // 2.2 Requirements & Site
    ['View requirements', ALL, () => ['GET', `/v1/projects/${P}/requirements/latest`]],
    ['Edit requirements', ['owner', 'architect'], () => ['PUT', `/v1/projects/${P}/requirements/draft`, { document: { ...REQUIREMENTS, floors: 2 } }]],
    ['Mark requirements complete', ['owner', 'architect'], () => ['POST', `/v1/projects/${P}/requirements`, { document: REQUIREMENTS, complete: true }]],
    ['View site analysis', ALL, () => ['GET', `/v1/projects/${P}/site`]],
    ['Edit orientation and soil data', ['owner', 'architect', 'technician'], () => ['PUT', `/v1/projects/${P}/site`, { northDeg: 0, roadSides: ['front'] }]],
    // 3.1 Generation & Editing
    ['Start generation', ['owner', 'architect'], () => ['POST', `/v1/projects/${P}/design-requests`, { seed: 5 }]],
    ['Select the project design', ['owner'], () => ['PUT', `/v1/projects/${P}/selected-design`, { designId: w.D }]],
    ['View 3D, 2D and section views', ALL, () => ['GET', `/v1/designs/${w.D}`]],
    ['Edit: structure layer (rename a room)', ['owner', 'architect'], edit(h => ({ type: 'updateRoom', roomId: roomOf(h, 'bedroom').id, name: 'Renamed' }))],
    ['Edit: materials layer (roof finish)', ['owner', 'architect', 'designer'], edit({ type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' })],
    ['Edit: furniture layer (a bed)', ['owner', 'designer'], item('bed-single', 'bedroom')],
    ['Edit: electrical layer (a socket)', ['owner', 'technician'], item('socket', 'bedroom')],
    ['Edit: plumbing layer (a basin)', ['owner', 'technician'], item('wash-basin', 'bathroom')],
    ['Edit: annotations layer (a note)', ['owner', 'architect', 'designer', 'technician'], edit(h => { const r = roomOf(h, 'living'); return { type: 'addNote', floor: 0, note: { id: randomUUID(), x: r.x + 1, y: r.y + 1, text: 'Note' } }; })],
    ['Save a named version', ['owner', 'architect', 'designer', 'technician'], () => ['POST', `/v1/designs/${w.D}/versions`, { label: 'Matrix' }]],
    ['Submit a version for review', ['owner'], () => ['POST', `/v1/projects/${P}/reviews`, { designId: w.D, versionId: w.V, reviewers: [] }]],
    ['Reopen an approved project', [], () => ['POST', `/v1/projects/${P}/reopen`], { skip: ['owner'] }],
    // 3.2 Collaboration
    ['Add and reply to comments', ALL, () => ['POST', `/v1/threads/${w.T}/comments`, { body: 'A reply' }]],
    ["Resolve a thread someone else started (condition 6)", [], () => ['POST', `/v1/threads/${w.T}/resolve`], { skip: ['owner'] }],
    // 4.1 Estimation
    ['View cost estimate', ALL, () => ['GET', `/v1/estimates/${w.E}`]],
    ['Create a new estimate', ['owner', 'architect', 'designer', 'technician'], () => ['POST', `/v1/projects/${P}/estimates`, { designId: w.D, versionId: w.V }]],
    ['Enter own prices', ['owner', 'technician'], () => ['PUT', `/v1/projects/${P}/prices/${encodeURIComponent(w.item)}`, { pricePaise: 4200 }]],
    // 4.2 AI
    ['Use the design assistant (condition 8)', ['owner', 'architect', 'designer', 'technician'], () => ['POST', `/v1/ai/designs/${w.D}/assistant`, { message: 'What is the total area?' }]],
    // 4.3 Export & Sharing
    ['Create share links', ['owner'], () => ['POST', `/v1/projects/${P}/share-links`, {}]],
    ['Export PDF report', ['owner', 'architect', 'designer', 'technician'], () => ['POST', '/v1/exports', { designId: w.D, versionId: w.V, format: 'pdf_report' }]],
    ['Export full design data (JSON)', ['owner'], () => ['POST', '/v1/exports', { designId: w.D, versionId: w.V, format: 'json' }]],
  ];
}

async function main() {
  const t0 = Date.now();
  const w = await build();
  const rows = matrix(w);
  const findings = [];
  let cells = 0;
  log(`checking ${rows.length} actions for ${ROLES.length} roles`);
  for (const [action, allowed, request, opts = {}] of rows) {
    const marks = [];
    for (const role of ROLES) {
      if (opts.skip?.includes(role)) { marks.push(`${role} -`); continue; }
      const [method, p, body] = await request(w);
      const r = await call(method, p, { token: w.users[role].token, body });
      cells++;
      const refused = r.status === 403 || r.status === 404;
      const should = allowed.includes(role);
      if (r.status === 404 && /^no route /.test(r.json?.detail ?? '')) findings.push(`${action}: the probe's path ${method} ${p} does not exist`);
      else if (should && refused) findings.push(`${action}: ${role} should be allowed, got ${r.status} ${r.text.slice(0, 160)}`);
      else if (!should && !refused) findings.push(`${action}: ${role} should be refused, got ${r.status} ${r.text.slice(0, 160)}`);
      marks.push(`${role} ${r.status}${should === !refused ? '' : '!'}`);
    }
    log(`  ${action}: ${marks.join(', ')}`);
  }
  log(`\n${cells} cells; ${findings.length ? `${findings.length} FINDING(S)` : 'no findings'} in ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const f of findings) log(`  - ${f}`);
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1]?.endsWith('roles.mjs')) main().catch(e => { log('probe failed:', e.stack); process.exit(2); });
export { MEMBERS_ONLY };
