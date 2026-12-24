import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { apply, evaluate, type EvaluationContext, type Layout } from '@housevision/design-engine';
import { DesignPage } from '../src/pages/DesignPage';
import { anchorPoint } from '../src/entities/collab';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const D = '22222222-2222-4222-8222-222222222222', P = '11111111-1111-4111-8111-111111111111';
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ARCH = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const start: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{ level: 0, rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 12, d: 16 }, { id: 'bath', type: 'bathroom', x: 17, y: 5, w: 6, d: 8 }],
    openings: [{ id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 4, width: 3 }] }],
};
const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };

type Thread = { id: string; anchor: any; status: 'open' | 'resolved'; createdBy: string; comments: any[]; [k: string]: unknown };
type Review = { id: string; versionId: string; status: string; reviewers: { userId: string; decision: string }[]; decisions: any[]; submittedBy: string; [k: string]: unknown };

function backend(me: string, role = me === OWNER ? 'owner' : 'architect', o: { inReview?: boolean } = {}) {
  useSession.getState().setTokens(tokens(1));
  const s = {
    layout: start, revision: 0, threads: [] as Thread[], reviews: [] as Review[], decisions: [] as any[], keys: [] as string[],
    versions: [{ id: 'v1', designId: D, number: 1, label: null as string | null, valid: true, hardViolations: 0, source: 'generated', revision: 0, createdBy: null, createdAt: '2026-12-20T10:00:00Z', approvedAt: null as string | null }],
  };
  const thread = (anchor: object, body: string, by = OWNER, mentions: string[] = []): Thread => ({
    id: crypto.randomUUID(), projectId: P, designId: D, anchor, status: 'open', createdBy: by, createdAt: '2026-12-23T10:00:00Z',
    resolvedBy: null, resolvedAt: null, lastActivityAt: '2026-12-23T10:00:00Z', comments: [{ id: crypto.randomUUID(), authorId: by, body, mentions, createdAt: '2026-12-23T10:00:00Z' }],
  });
  const review = (versionId: string, reviewers: string[]): Review => ({
    id: crypto.randomUUID(), projectId: P, designId: D, versionId, status: 'open', submittedBy: OWNER, submittedAt: '2026-12-23T11:00:00Z',
    closedAt: null, closedReason: null, decisions: [], reviewers: [OWNER, ...reviewers].map(userId => ({ userId, decision: 'pending' })),
  });
  if (o.inReview) s.reviews.push(review('v1', [ARCH]));
  const find = (path: string) => s.threads.find(t => path.includes(t.id))!;
  const gw = fakeGateway({
    'GET /v1/users/me': () => ({ body: { id: me, name: 'Me' } }),
    [`GET /v1/projects/${P}`]: () => ({ body: { id: P, name: 'House', myRole: role, ownerId: OWNER, state: 'active', status: s.reviews.some(r => r.status === 'open') ? 'in_review' : 'design_selected' } }),
    [`GET /v1/projects/${P}/members`]: () => ({ body: { items: [
      { userId: OWNER, displayName: 'Asha Owner', role: 'owner', joinedAt: '' }, { userId: ARCH, displayName: 'Ravi Architect', role: 'architect', joinedAt: '' }] } }),
    [`GET /v1/designs/${D}`]: () => {
      const e = evaluate(s.layout, context);
      return { body: { id: D, projectId: P, focus: 'best-match', scores: e.scores, metrics: e.metrics, totalArea: 0, valid: e.validation.valid, context, head: { revision: s.revision, layout: s.layout, validation: e.validation, updatedAt: '' } } };
    },
    [`POST /v1/designs/${D}/commands`]: ({ body }) => {
      s.layout = apply(s.layout, body.command).layout;
      const open = s.reviews.find(r => r.status === 'open');
      let versionSaved;
      if (open) { // design-svc saves a version on the first edit under review; collab-svc then withdraws the review
        const v = { ...s.versions[0], id: crypto.randomUUID(), number: s.versions.length + 1, label: 'Edited during review', source: 'saved', revision: s.revision + 1 };
        s.versions.unshift(v);
        Object.assign(open, { status: 'superseded', closedReason: 'the design was edited after this version was submitted' });
        versionSaved = { id: v.id, number: v.number };
      }
      return { body: { revision: ++s.revision, inverse: body.command, totalArea: 0, ...evaluate(s.layout, context), ...(versionSaved ? { versionSaved } : {}) } };
    },
    [`GET /v1/designs/${D}/versions`]: () => ({ body: { items: s.versions, nextCursor: null } }),
    [`POST /v1/designs/${D}/versions`]: ({ headers }) => {
      s.keys.push(headers['idempotency-key']);
      const v = { ...s.versions[0], id: crypto.randomUUID(), number: s.versions.length + 1, label: 'For review', source: 'saved', revision: s.revision };
      s.versions.unshift(v);
      return { status: 201, body: v };
    },
    [`GET /v1/projects/${P}/estimates/context`]: () => ({ status: 404, body: { title: 'Not found', status: 404 } }),
    [`GET /v1/projects/${P}/threads`]: ({ path }) => {
      const q = new URLSearchParams(path.split('?')[1]);
      return { body: { items: s.threads.filter(t => (!q.get('status') || t.status === q.get('status')) && (!q.get('author') || t.comments.some(c => c.authorId === q.get('author')))) } };
    },
    [`POST /v1/projects/${P}/threads`]: ({ body, headers }) => {
      s.keys.push(headers['idempotency-key']);
      const t = thread(body.anchor, body.body, me, body.mentions);
      s.threads.unshift(t);
      return { status: 201, body: t };
    },
    ...Object.fromEntries(['comments', 'resolve', 'reopen'].map(a => [`POST /v1/threads/:id/${a}`, () => ({})])),
    [`GET /v1/projects/${P}/reviews`]: () => ({ body: { items: [...s.reviews].reverse() } }),
    [`POST /v1/projects/${P}/reviews`]: ({ body }) => {
      for (const r of s.reviews) if (r.status === 'open') r.status = 'superseded';
      const r = review(body.versionId, body.reviewers);
      s.reviews.push(r);
      return { status: 201, body: r };
    },
  });
  // Thread and review actions carry the id in the path: route them by prefix.
  const base = gw.fetchMock.getMockImplementation()!;
  gw.fetchMock.mockImplementation(async (input, init = {}) => {
    const url = new URL(String(input), 'http://localhost'), method = init.method ?? 'GET', body = init.body ? JSON.parse(String(init.body)) : undefined;
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' } });
    const m = /^\/v1\/threads\/([^/]+)\/(comments|resolve|reopen)$/.exec(url.pathname);
    if (m && method === 'POST') {
      gw.calls.push({ method, path: url.pathname, body, headers: {} });
      const t = find(m[1]);
      if (m[2] === 'comments') t.comments.push({ id: crypto.randomUUID(), authorId: me, body: body.body, mentions: body.mentions, createdAt: '2026-12-23T12:00:00Z' });
      else t.status = m[2] === 'resolve' ? 'resolved' : 'open';
      return json(t, m[2] === 'comments' ? 201 : 200);
    }
    const r = /^\/v1\/reviews\/([^/]+)\/(decisions|cancel)$/.exec(url.pathname);
    if (r && method === 'POST') {
      const rev = s.reviews.find(x => x.id === r[1])!;
      if (r[2] === 'cancel') { rev.status = 'cancelled'; return json(rev); }
      if (body.decision === 'request_changes' && !body.comment) return json({ title: 'Validation failed', status: 422 }, 422);
      s.decisions.push(body);
      const d = { id: crypto.randomUUID(), reviewerId: me, versionId: rev.versionId, decision: body.decision, comment: body.comment ?? null, createdAt: '2026-12-23T12:00:00Z' };
      rev.decisions.push(d);
      rev.reviewers.find(x => x.userId === me)!.decision = body.decision;
      if (body.decision === 'request_changes') rev.status = 'changes_requested';
      else if (rev.reviewers.every(x => x.decision === 'approve')) { rev.status = 'approved'; s.versions.find(v => v.id === rev.versionId)!.approvedAt = '2026-12-23T12:00:00Z'; }
      return json(rev, 201);
    }
    return base(input, init);
  });
  return { s, gw, thread };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/designs/${D}`]}><Routes>
    <Route path="/designs/:designId" element={<DesignPage />} />
  </Routes></MemoryRouter></QueryClientProvider>);
}
const panel = async (name: string) => (await screen.findByRole('heading', { name, level: 2 })).closest('.card') as HTMLElement;

describe('comments on the plan (FR-COL-21..27)', () => {
  it('pins open comments on the plan, follows moved elements and marks removed ones', () => {
    expect(anchorPoint(start, { floor: 0, x: 1, y: 1, elementId: 'hall' })).toEqual({ x: 11, y: 13, removed: false });
    const moved = apply(start, { type: 'moveRoom', roomId: 'bath', x: 20, y: 20 }).layout;
    expect(anchorPoint(moved, { floor: 0, x: 20, y: 9, elementId: 'bath' })).toEqual({ x: 23, y: 24, removed: false });
    expect(anchorPoint(start, { floor: 0, x: 4, y: 4, elementId: 'gone' })).toEqual({ x: 4, y: 4, removed: true });
    expect(anchorPoint(start, { floor: 0, x: 4, y: 4 })).toEqual({ x: 4, y: 4, removed: false });
  });

  it('adds a comment about an element with a mention, replies and resolves', async () => {
    const { s, thread } = backend(OWNER);
    s.threads.push(thread({ floor: 0, x: 3, y: 3, elementId: 'gone' }, 'Was this wall needed?', ARCH));
    renderPage();
    const comments = await panel('Comments');
    expect(await within(comments).findByText('Was this wall needed?')).toBeInTheDocument();
    expect(within(comments).getByText(/About an item that was removed/)).toBeInTheDocument();
    expect(within(comments).getByText('Ravi Architect', { selector: 'strong' })).toBeInTheDocument();
    expect(document.querySelectorAll('.comment-pin.removed')).toHaveLength(1);

    const user = userEvent.setup();
    const form = within(comments).getByRole('region', { name: 'New comment' });
    await user.selectOptions(within(form).getByLabelText(/^About/), 'Living');
    await user.type(within(form).getByLabelText('Comment'), 'Make this wider');
    await user.click(within(form).getByRole('checkbox', { name: 'Ravi Architect' }));
    await user.click(within(form).getByRole('button', { name: 'Add comment' }));
    await within(comments).findByText('Make this wider');
    expect(s.threads[0].anchor).toEqual({ floor: 0, x: 11, y: 13, view: 'plan', elementId: 'hall' });
    expect(s.threads[0].comments[0].mentions).toEqual([ARCH]);
    expect(s.keys).toHaveLength(1);
    expect(within(comments).getByText('Mentioned Ravi Architect')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('.comment-pin')).toHaveLength(2));

    const mine = within(comments).getByText('Make this wider').closest('.thread') as HTMLElement;
    await user.click(within(mine).getByRole('button', { name: 'Reply' }));
    await user.type(within(mine).getByLabelText('Reply'), 'Two feet more');
    await user.click(within(mine).getByRole('button', { name: 'Send reply' }));
    await within(comments).findByText('Two feet more');
    await user.click(within(mine).getByRole('button', { name: 'Resolve' }));
    // The list shows open comments, so the resolved one leaves it; "All" brings it back with Reopen.
    await waitFor(() => expect(within(comments).queryByText('Make this wider')).not.toBeInTheDocument());
    await user.selectOptions(within(comments).getByLabelText('Show'), 'All');
    expect(await within(comments).findByRole('button', { name: 'Reopen' })).toBeInTheDocument();
  });

  it('lets only the author or the Owner resolve', async () => {
    const { s, thread } = backend(ARCH);
    s.threads.push(thread({ floor: 0, x: 11, y: 13, elementId: 'hall' }, 'Owner note'));
    renderPage();
    const comments = await panel('Comments');
    await within(comments).findByText('Owner note');
    expect(within(comments).getByText(/About Living/)).toBeInTheDocument();
    expect(within(comments).queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
    expect(within(comments).getByRole('button', { name: 'Reply' })).toBeInTheDocument();
  });
});

describe('review and approval (FR-COL-28..32, ADR-027)', () => {
  it('lets the Owner submit the plan as it is now, saving it as a version, and choose reviewers', async () => {
    const { s } = backend(OWNER);
    s.revision = 3; // edited since version 1
    renderPage();
    const review = await panel('Review');
    const user = userEvent.setup();
    expect(await within(review).findByLabelText('Version')).toHaveValue('now');
    await user.click(within(review).getByRole('checkbox', { name: /Ravi Architect/ }));
    await user.click(within(review).getByRole('button', { name: 'Submit for review' }));
    await within(review).findByRole('list', { name: 'Reviewers' });
    expect(s.versions[0]).toMatchObject({ number: 2, revision: 3 });
    expect(s.reviews[0]).toMatchObject({ versionId: s.versions[0].id, reviewers: [{ userId: OWNER }, { userId: ARCH }] });
    expect(within(review).getByText('You: Not yet decided')).toBeInTheDocument();
    expect(within(review).getByText('Ravi Architect: Not yet decided')).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Approve this version' }));
    expect(await within(review).findByText('You: Approved')).toBeInTheDocument();
    expect(s.decisions).toEqual([{ decision: 'approve' }]);
  });

  it('asks a reviewer for a reason before requesting changes', async () => {
    const { s } = backend(ARCH, 'architect', { inReview: true });
    renderPage();
    const review = await panel('Review');
    const user = userEvent.setup();
    await user.click(await within(review).findByRole('button', { name: 'Ask for changes' }));
    expect(within(review).getByRole('button', { name: 'Send' })).toBeDisabled();
    await user.type(within(review).getByLabelText('What should change?'), 'Bigger kitchen');
    await user.click(within(review).getByRole('button', { name: 'Send' }));
    expect(s.decisions).toEqual([{ decision: 'request_changes', comment: 'Bigger kitchen' }]);
    expect(await within(review).findByText('Changes asked for')).toBeInTheDocument();
    expect(within(review).queryByRole('button', { name: 'Submit for review' })).not.toBeInTheDocument(); // only the Owner submits
  });

  it('shows the approval and marks the approved version', async () => {
    const { s } = backend(ARCH, 'architect', { inReview: true });
    s.reviews[0].reviewers[0].decision = 'approve';
    renderPage();
    const review = await panel('Review');
    const user = userEvent.setup();
    await user.click(await within(review).findByRole('button', { name: 'Approve this version' }));
    expect(await within(review).findByText('Approved')).toBeInTheDocument();
    expect(await within(await panel('Versions')).findByText('Approved')).toBeInTheDocument();
  });

  it('tells the editor when an edit withdrew the review', async () => {
    backend(OWNER, 'owner', { inReview: true });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    await user.click(screen.getByRole('button', { name: /^Living/ }));
    const width = screen.getByLabelText('Width');
    await user.clear(width); await user.type(width, '13{Enter}');
    expect(await screen.findByText('The review was withdrawn', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/saved as version 2/)).toBeInTheDocument();
  });
});
