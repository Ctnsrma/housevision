import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Layout } from '@housevision/design-engine';
import { AppRoutes } from '../src/app/App';
import { FloorPlan } from '../src/entities/design';
import { REFRESH_KEY, useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const P = '11111111-1111-4111-8111-111111111111';
const D = '22222222-2222-4222-8222-222222222222';

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></QueryClientProvider>);
}
const signedIn = () => useSession.getState().setTokens(tokens(1));

const layout: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'living',
  floors: [{ level: 0, rooms: [
    { id: 'living', type: 'living_dining', x: 3, y: 5, w: 14, d: 16 },
    { id: 'bed1', type: 'bedroom', x: 17, y: 5, w: 10, d: 12 },
  ], openings: [{ id: 'e', kind: 'door', room: 'living', side: 'front', offset: 2, width: 3.5 }] }],
};
const project = { id: P, name: 'Sharma house', region: 'IN-PB-LDH', status: 'requirements_complete', state: 'active', myRole: 'owner', previewUrl: null, ownerId: 'u', description: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' };
const me = { id: 'u', name: 'Asha', email: 'a@example.com', emailVerified: true, accountType: 'homeowner', roles: ['user'], createdAt: '2026-12-01T00:00:00Z' };
const summary = { id: D, projectId: P, designRequestId: 'r1', reqVersionId: 'v1', rank: 1, focus: 'best-match', bestMatch: true, scores: { budget: 0.7, space: 0.6, light: 0.8, vastu: 0.5, composite: 0.66 }, totalArea: 700, valid: true, outdated: false, selected: false, createdAt: '2026-12-20T00:00:00Z' };
const requirement = {
  id: 'v1', projectId: P, version: 2, complete: true, valid: true, createdBy: 'u', createdAt: '2026-12-20T00:00:00Z',
  document: { unit: 'ft', plot: { width: 30, depth: 40 }, builtUpArea: 700, floors: 1, budgetPaise: 400000000, budgetIncludesInteriors: false, constructionType: 'rcc_frame', rooms: { bedrooms: 2, bathrooms: 1, kitchens: 1, attachedBathrooms: 0, livingDining: 'combined', parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [] }, style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'], vastu: true },
  check: { valid: true, issues: [], ruleSetVersion: 'IN@1', rulesArePlaceholder: true, figures: { plotArea: 1200, buildableArea: 704, builtUpPerFloor: 700, far: 0.58, maxFar: 1.75, minCostPaise: 126000000, unit: 'ft' } },
};

describe('routing and sign-in', () => {
  it('sends anonymous visitors to sign in, then back where they were going', async () => {
    useSession.getState().clear();
    fakeGateway({
      'POST /v1/auth/login': ({ body }) => (body.password === 'correct horse battery' ? { body: tokens(1) } : { status: 401, body: { title: 'Unauthorized', status: 401 } }),
      'GET /v1/users/me': () => ({ body: me }),
      'GET /v1/projects': () => ({ body: { items: [project], nextCursor: null } }),
    });
    renderAt('/projects');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/incorrect/);

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('link', { name: 'Sharma house' })).toBeInTheDocument();
    expect(localStorage.getItem(REFRESH_KEY)).toBe('refresh-1');
    expect(screen.getByText('Asha')).toBeInTheDocument();
  });

  it('checks registration fields before calling the server, then confirms without revealing the account', async () => {
    useSession.getState().clear();
    const gw = fakeGateway({ 'POST /v1/auth/register': () => ({ status: 202, body: { message: 'ok' } }) });
    renderAt('/register');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Use at least 10 characters')).toBeInTheDocument();
    expect(gw.calls).toHaveLength(0);
    await user.type(screen.getByLabelText('Full name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'long enough pw');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/If the address can be used/)).toBeInTheDocument();
    expect(gw.calls[0].body).toMatchObject({ name: 'Asha', accountType: 'homeowner', acceptTerms: true });
  });
});

describe('project pages', () => {
  it('saves requirements as a new version and shows the engine\'s hard issues', async () => {
    signedIn();
    const gw = fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      [`GET /v1/projects/${P}`]: () => ({ body: { ...project, status: 'draft' } }),
      [`GET /v1/projects/${P}/requirements/latest`]: () => ({ status: 404, body: { title: 'Not found', status: 404 } }),
      [`GET /v1/projects/${P}/site`]: () => ({ status: 404, body: { title: 'Not found', status: 404 } }),
      [`POST /v1/projects/${P}/requirements`]: ({ body }) => (body.complete
        ? { status: 422, body: { title: 'Validation failed', status: 422, detail: 'requirements cannot be marked complete while a hard constraint fails', errors: [{ path: '/builtUpArea', message: 'Built-up area exceeds what the plot allows' }] } }
        : { status: 201, body: { ...requirement, complete: false, document: body.document } }),
    });
    renderAt(`/projects/${P}`);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Sharma house' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Save and mark complete' }));
    expect(await screen.findByText('Built-up area exceeds what the plot allows')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save draft version' }));
    expect(await screen.findByText(/Version 2/)).toBeInTheDocument();
    const posts = gw.calls.filter(c => c.method === 'POST');
    expect(posts[1].body.document).toMatchObject({ plot: { width: 30, depth: 50 }, budgetPaise: 400_000_000 });
    expect(posts[0].headers['idempotency-key']).not.toBe(posts[1].headers['idempotency-key']);
    expect(screen.getByText(/No site details yet/)).toBeInTheDocument();
  });

  it('follows a run, then shows the options and lets the Owner select one (FR-GEN-03, 20..27)', async () => {
    signedIn();
    let polls = 0;
    let selected = false;
    const run = (status: string) => ({ id: 'r1', projectId: P, reqVersionId: 'v1', seed: 1, status, assumptions: [], explanation: null, failureReason: null, createdAt: '', finishedAt: null,
      progress: { generation: 30, generations: 60, percent: 50, feasible: 4 }, designs: status === 'completed' ? [{ ...summary, selected }] : [] });
    const gw = fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      [`GET /v1/projects/${P}`]: () => ({ body: project }),
      [`GET /v1/projects/${P}/requirements/latest`]: () => ({ body: requirement }),
      [`GET /v1/projects/${P}/design-requests?limit=1`]: () => ({ body: { items: polls++ === 0 ? [] : [run(polls > 2 ? 'completed' : 'queued')], nextCursor: null } }),
      [`POST /v1/projects/${P}/design-requests`]: () => ({ status: 202, body: run('queued') }),
      [`GET /v1/projects/${P}/designs`]: () => ({ body: { items: [{ ...summary, selected }], selectedDesignId: selected ? D : null } }),
      [`GET /v1/designs/${D}`]: () => ({ body: { ...summary, head: { revision: 0, layout, validation: { valid: true, violations: [] }, updatedAt: '' }, metrics: { daylight: { summer: 0.5, winter: 0.6 } } } }),
      [`PUT /v1/projects/${P}/selected-design`]: () => { selected = true; return { body: { designId: D, selectedBy: 'u', selectedAt: '' } }; },
    });
    renderAt(`/projects/${P}?tab=designs`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Generate designs' }));
    expect(await screen.findByText(/Generating designs/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Generation progress' })).toHaveAttribute('value', '50');
    expect(screen.getByRole('button', { name: 'Generate new options' })).toBeDisabled();

    const card = (await screen.findByRole('list', { name: 'Design options' }, { timeout: 5000 })).querySelector('li')!;
    expect(within(card).getByText('Best match', { selector: 'h3' })).toBeInTheDocument();
    expect(within(card).getByRole('meter', { name: 'Overall' })).toHaveAttribute('aria-valuenow', '66');
    expect(await within(card).findByRole('img', { name: /ground floor plan/ })).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Select this design' }));
    await waitFor(() => expect(within(card).getByText('Selected')).toBeInTheDocument());
    expect(gw.calls.some(c => c.method === 'PUT')).toBe(true);
  }, 15_000);

  it('hides generate and select from a Viewer', async () => {
    signedIn();
    fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      [`GET /v1/projects/${P}`]: () => ({ body: { ...project, myRole: 'viewer' } }),
      [`GET /v1/projects/${P}/requirements/latest`]: () => ({ body: requirement }),
      [`GET /v1/projects/${P}/design-requests?limit=1`]: () => ({ body: { items: [], nextCursor: null } }),
      [`GET /v1/projects/${P}/designs`]: () => ({ body: { items: [], selectedDesignId: null } }),
    });
    renderAt(`/projects/${P}?tab=designs`);
    expect(await screen.findByRole('heading', { name: 'Sharma house' })).toBeInTheDocument();
    await screen.findByRole('tabpanel');
    expect(screen.queryByRole('button', { name: /Generate/ })).toBeNull();
  });
});

describe('floor plan', () => {
  it('draws every room with a label, road side at the bottom', () => {
    render(<FloorPlan layout={layout} />);
    const svg = screen.getByRole('img');
    expect(svg).toHaveAccessibleName(/ground floor: Living \+ dining, Bedroom/);
    const bed = svg.querySelector('[data-room="bed1"] rect')!;
    expect(bed.getAttribute('y')).toBe(String(40 - (5 + 12))); // flipped: front at the bottom
    expect(svg.querySelectorAll('line.door')).toHaveLength(1);
  });
});
