import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PLACEHOLDER_CATALOG } from '@housevision/estimation';
import { AdminPage } from '../src/pages/AdminPage';
import { AppHeader } from '../src/widgets/AppHeader';
import { applyPriceCsv } from '../src/features/admin/csv';
import { diff } from '../src/shared/lib/diff';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const rules = {
  version: 'IN-PB@1', region: 'IN-PB', placeholder: true, source: 'PLACEHOLDER',
  setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
  minRoomArea: { bedroom: 100, kitchen: 50, bathroom: 30 }, circulationFactor: 1.2, parkingSlotArea: 135,
  minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000 }, interiorsFactor: 1.35, seismicZone: 'IV',
  soilDefaults: { soilType: 'unknown', sbcKnPerM2ByType: { sandy: 100, unknown: 50 }, groundwaterDepthM: 2 },
};
const summary = (version: string, extra = {}) => ({ version, region: version.split('@')[0], revision: Number(version.split('@')[1]), placeholder: true, source: 'PLACEHOLDER', createdAt: '2026-12-01T00:00:00Z', createdBy: null, ...extra });
const me = (roles: string[]) => ({ id: ME, name: 'Asha Admin', email: 'asha@example.test', emailVerified: true, accountType: 'homeowner', roles, createdAt: '' });

function renderAdmin(path: string, routes: Parameters<typeof fakeGateway>[0]) {
  useSession.getState().setTokens(tokens(1));
  const gw = fakeGateway(routes);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>
    <AppHeader /><Routes><Route path="/admin/*" element={<AdminPage />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
  return gw;
}

describe('diff', () => {
  it('lists changed leaves by path and matches list items by id', () => {
    expect(diff({ a: { b: 1, c: 2 }, items: [{ id: 'x', p: 1 }, { id: 'y', p: 2 }] }, { a: { b: 1, c: 3 }, items: [{ id: 'y', p: 2 }, { id: 'x', p: 5 }] }))
      .toEqual([{ path: 'a.c', before: 2, after: 3 }, { path: 'items.x.p', before: 1, after: 5 }]);
    expect(diff(null, { active: false })).toEqual([{ path: 'active', before: undefined, after: false }]);
    expect(diff({ v: 1, k: 1 }, { v: 2, k: 1 }, ['v'])).toEqual([]);
  });
});

describe('price import from CSV (FR-ADM-06)', () => {
  const items = PLACEHOLDER_CATALOG.items;
  it('updates the listed items in rupees and leaves the rest', () => {
    const r = applyPriceCsv('id,low,likely,high,gstPct\ncement,"400",420.50,"₹4,50"\nsand,2000,2200,2500,\n', items);
    expect(r.errors).toEqual([]);
    expect(r.changed).toBe(2);
    expect(r.items!.find(i => i.id === 'cement')!.price).toEqual({ low: 40000, likely: 42050, high: 45000 });
    expect(r.items!.find(i => i.id === 'sand')!.gstPct).toBe(items.find(i => i.id === 'sand')!.gstPct);
    expect(r.items!.find(i => i.id === 'steel')).toEqual(items.find(i => i.id === 'steel'));
  });
  it('refuses the whole file with every problem listed', () => {
    const r = applyPriceCsv('id,low,likely,high\ncement,400,420,450\nunobtainium,1,2,3\nsand,0,2,3\nsteel,90,80,100\ncement,1,2,3\n', items);
    expect(r.items).toBeUndefined();
    expect(r.errors).toEqual([
      'Row 3 (unobtainium): no item with this id in the catalog.',
      'Row 4 (sand): low must be a price above zero, got "0".',
      'Row 5 (steel): prices must go low ≤ likely ≤ high.',
      'Row 6 (cement): this item appears more than once.',
    ]);
    expect(applyPriceCsv('item,price\nx,1', items).errors[0]).toMatch(/Missing: id, low, likely, high/);
    expect(applyPriceCsv('', items).errors).toEqual(['The file is empty.']);
  });
});

describe('admin console', () => {
  it('is reached from the header only by admins, and each admin sees the sections of their duty', async () => {
    renderAdmin('/admin', {
      'GET /v1/users/me': () => ({ body: me(['user', 'support']) }),
      'GET /v1/admin/overview': () => ({ body: { roles: ['user', 'support'], areas: ['users'], recent: { items: [] } } }),
    });
    expect(await screen.findByRole('link', { name: 'Admin' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Admin sections' });
    expect(within(nav).getAllByRole('link').map(l => l.textContent)).toEqual(['Overview', 'Accounts', 'Billing', 'Audit log']);
    expect(await screen.findByText('Recent admin actions')).toBeInTheDocument();
    expect(screen.queryByText('Rules in use')).not.toBeInTheDocument();
  });

  it('tells a non-admin the area is not for them, with no link in the header', async () => {
    renderAdmin('/admin/rules', { 'GET /v1/users/me': () => ({ body: me(['user']) }) });
    expect(await screen.findByText('This area is for platform admins.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('publishes a rules revision with its changes shown first, and shows every problem the service finds (FR-ADM-04, 12)', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const gw = renderAdmin('/admin/rules', {
      'GET /v1/users/me': () => ({ body: me(['user', 'content_admin']) }),
      'GET /v1/rule-sets': () => ({ body: { items: [summary('IN@1'), summary('IN-PB@1')] } }),
      'GET /v1/rule-sets/IN-PB@1': () => ({ body: rules }),
      'POST /v1/rule-sets': ({ body }) => (++attempt === 1
        ? { status: 422, body: { title: 'Validation failed', status: 422, detail: 'Validation failed', errors: [{ path: '/setbacks/rear', message: 'Too small: expected number to be >=0' }] } }
        : { status: 201, body: { ...rules, ...body, version: 'IN-PB@2' } }),
    });
    await user.click(await screen.findByRole('button', { name: /IN-PB@1/ }));
    await user.click(await screen.findByRole('button', { name: 'Change these rules' }));
    const publish = screen.getByRole('button', { name: 'Publish revision' });
    expect(publish).toBeDisabled(); // nothing changed yet
    const front = screen.getByLabelText('Front');
    await user.clear(front); await user.type(front, '6');
    await user.clear(screen.getByLabelText('Rear')); await user.type(screen.getByLabelText('Rear'), '-1');
    const changes = screen.getByRole('table', { name: 'Changes from IN-PB@1' });
    expect(within(changes).getByRole('rowheader', { name: 'Setbacks › Front' }).closest('tr')!.textContent).toContain('56');
    await user.type(screen.getByLabelText(/Reason for the change/), 'Amendment 4');
    await user.click(publish);
    expect(await screen.findByText('Not published')).toBeInTheDocument();
    expect(screen.getAllByText('Too small: expected number to be >=0').length).toBeGreaterThan(0);
    await user.clear(screen.getByLabelText('Rear')); await user.type(screen.getByLabelText('Rear'), '3');
    await user.click(publish);
    expect(await screen.findByText(/Published IN-PB@2/)).toBeInTheDocument();
    const sent = gw.calls.filter(c => c.method === 'POST').at(-1)!.body;
    expect(sent).toMatchObject({ region: 'IN-PB', reason: 'Amendment 4', setbacks: { front: 6, rear: 3 }, minCostPerSqftPaise: { rcc_frame: 180000 } });
    expect(sent.version).toBeUndefined();
  });

  it('restores an old rules revision by publishing its values as the newest (FR-ADM-10)', async () => {
    const user = userEvent.setup();
    const gw = renderAdmin('/admin/rules', {
      'GET /v1/users/me': () => ({ body: me(['user', 'super_admin']) }),
      'GET /v1/rule-sets': () => ({ body: { items: [summary('IN-PB@2'), summary('IN-PB@1')] } }),
      'GET /v1/rule-sets/IN-PB@1': () => ({ body: rules }),
      'GET /v1/rule-sets/IN-PB@2': () => ({ body: { ...rules, version: 'IN-PB@2', setbacks: { ...rules.setbacks, front: 8 } } }),
      'POST /v1/rule-sets': ({ body }) => ({ status: 201, body: { ...rules, ...body, version: 'IN-PB@3' } }),
    });
    await user.click(await screen.findByRole('button', { name: /IN-PB@1/ }));
    await user.click(await screen.findByRole('button', { name: 'Restore this revision' }));
    expect(screen.getByRole('table', { name: 'Changes from IN-PB@2' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publish revision' }));
    await screen.findByText(/Published IN-PB@3/);
    expect(gw.calls.find(c => c.method === 'POST')!.body).toMatchObject({ setbacks: { front: 5 }, source: 'Restored from IN-PB@1', reason: 'Restore IN-PB@1' });
  });

  it('imports prices from a file, shows the changes in rupees, and publishes the list (FR-ADM-05, 06)', async () => {
    const user = userEvent.setup();
    const gw = renderAdmin('/admin/prices', {
      'GET /v1/users/me': () => ({ body: me(['user', 'content_admin']) }),
      'GET /v1/price-catalogs': () => ({ body: { items: [{ ...summary('IN@1'), priceDate: '2026-12-01' }] } }),
      'GET /v1/price-catalogs/IN@1': () => ({ body: PLACEHOLDER_CATALOG }),
      'POST /v1/price-catalogs': ({ body }) => ({ status: 201, body: { ...body, version: 'IN@2' } }),
    });
    await user.click(await screen.findByRole('button', { name: /IN@1/ }));
    await user.click(await screen.findByRole('button', { name: 'Change these prices' }));
    const file = screen.getByLabelText('Price file (CSV)');
    await user.upload(file, new File(['id,low,likely,high\ncement,1,2,3\nnope,1,2,3\n'], 'bad.csv', { type: 'text/csv' }));
    expect(await screen.findByText('Row 3 (nope): no item with this id in the catalog.')).toBeInTheDocument();
    // Nothing from the refused file was used: only the price date (today) differs.
    expect(within(screen.getByRole('table', { name: 'Changes from IN@1' })).getAllByRole('rowheader').map(r => r.textContent)).toEqual(['Price date']);
    await user.upload(file, new File(['id,low,likely,high\ncement,400,450,500\n'], 'ok.csv', { type: 'text/csv' }));
    expect(await screen.findByText(/Updated 1 item from the file/)).toBeInTheDocument();
    const changes = screen.getByRole('table', { name: 'Changes from IN@1' });
    expect(within(changes).getByRole('rowheader', { name: 'Items › Cement › Price › Likely' }).closest('tr')!.textContent).toContain('₹450');
    await user.click(screen.getByRole('button', { name: 'Publish price list' }));
    await screen.findByText(/Published IN@2/);
    const sent = gw.calls.find(c => c.method === 'POST')!.body;
    expect(sent.items.find((i: { id: string }) => i.id === 'cement').price).toEqual({ low: 40000, likely: 45000, high: 50000 });
    expect(sent.factors).toEqual(PLACEHOLDER_CATALOG.factors);
    expect(sent.version).toBeUndefined();
  });

  it('finds an account and deactivates it with a reason; a Super Admin can change roles (FR-ADM-19, 20)', async () => {
    const user = userEvent.setup();
    let status = 'active';
    const gw = renderAdmin('/admin/users', {
      'GET /v1/users/me': () => ({ body: me(['user', 'super_admin']) }),
      'GET /v1/admin/users': () => ({ body: { items: [
        { id: OTHER, name: 'Bina', email: 'bina@example.test', accountType: 'architect', roles: ['user'], emailVerified: true, status, createdAt: '2026-12-01T00:00:00Z', lastActiveAt: null },
        { ...me(['user', 'super_admin']), status: 'active', lastActiveAt: null },
      ] } }),
      [`POST /v1/admin/users/${OTHER}/deactivate`]: () => { status = 'deactivated'; return { status: 204 }; },
      [`PUT /v1/admin/users/${OTHER}/roles`]: ({ body }) => ({ body: { roles: ['user', ...body.roles] } }),
    });
    await user.type(await screen.findByLabelText('Name or email'), 'bina');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('This is you')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    await user.type(screen.getByLabelText(/^Reason/), 'Asked to close');
    await user.click(screen.getByRole('button', { name: 'Deactivate Bina' }));
    expect(await screen.findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(gw.calls.find(c => c.path.endsWith('/deactivate'))!.body).toEqual({ reason: 'Asked to close' });
    await user.click(screen.getByRole('button', { name: 'Roles' }));
    await user.click(screen.getByLabelText('Content Admin'));
    await user.click(screen.getByRole('button', { name: 'Save roles' }));
    await waitFor(() => expect(gw.calls.find(c => c.method === 'PUT')!.body).toEqual({ roles: ['content_admin'] }));
  });

  it('shows the audit log with who, why and what changed (FR-ADM-03)', async () => {
    const user = userEvent.setup();
    renderAdmin('/admin/audit', {
      'GET /v1/users/me': () => ({ body: me(['user', 'super_admin']) }),
      'GET /v1/admin/audit?limit=20': () => ({ body: { items: [{
        id: 'e1', at: '2026-12-23T10:00:00Z', producer: 'site-svc', action: 'rule_set.published', area: 'content',
        actor: { id: ME, name: 'Asha Admin', email: 'asha@example.test' }, target: { type: 'rule_set', id: 'IN-PB@2', label: 'IN-PB' },
        summary: 'Published rules IN-PB@2, replacing IN-PB@1', reason: 'Amendment 4',
        before: { version: 'IN-PB@1', setbacks: { front: 5 } }, after: { version: 'IN-PB@2', setbacks: { front: 6 } },
      }], nextCursor: null } }),
    });
    expect(await screen.findByText('Published rules IN-PB@2, replacing IN-PB@1')).toBeInTheDocument();
    expect(screen.getByText(/by Asha Admin \(asha@example.test\)/)).toBeInTheDocument();
    expect(screen.getByText('Reason: Amendment 4')).toBeInTheDocument();
    await user.click(screen.getByText('What changed'));
    const t = screen.getByRole('table', { name: 'IN-PB@2' });
    expect(within(t).getAllByRole('row')).toHaveLength(2);
    expect(within(t).getByRole('rowheader').textContent).toBe('Setbacks › Front');
    expect(screen.getByLabelText('Show')).toBeInTheDocument();
  });
});
