import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { apply, evaluate, type Command, type EvaluationContext, type Layout } from '@housevision/design-engine';
import { compareEstimates, estimate, PLACEHOLDER_CATALOG, suggestMaterials, type EstimateInputs } from '@housevision/estimation';
import { DesignPage } from '../src/pages/DesignPage';
import { EstimatePage } from '../src/pages/EstimatePage';
import { EstimateComparePage, signed } from '../src/pages/EstimateComparePage';
import { useSession } from '../src/shared/api';
import { lakh } from '../src/shared/lib/format';
import { fakeGateway, tokens } from './fake-gateway';

const D = '22222222-2222-4222-8222-222222222222', P = '11111111-1111-4111-8111-111111111111', V = '33333333-3333-4333-8333-333333333333';
const start: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{ level: 0, rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 12, d: 16 }, { id: 'bath', type: 'bathroom', x: 17, y: 5, w: 6, d: 8 }],
    openings: [{ id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 4, width: 3 }, { id: 'd2', kind: 'door', room: 'hall', side: 'right', offset: 2, width: 3 }] }],
};
const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };
const inputs: EstimateInputs = { constructionType: 'rcc_frame', foundation: 'isolated', seismicZone: 'III', soilAssumed: true };
const budget = { budgetPaise: 30_00_000_00, includesInteriors: false };

function backend(myRole = 'owner') {
  useSession.getState().setTokens(tokens(1));
  const s = { layout: start, revision: 0, versions: [] as { id: string; revision: number; layout: Layout }[], estimates: [] as ReturnType<typeof saved>[], sent: [] as Command[], prices: {} as Record<string, number> };
  const saved = (layout: Layout, contingencyPct: number) => {
    const result = estimate(layout, inputs, PLACEHOLDER_CATALOG, { contingencyPct, userPrices: s.prices, budget, asOf: '2026-12-23' });
    return { id: crypto.randomUUID(), projectId: P, designId: D, versionId: V, catalogVersion: 'IN@1', priceDate: '2026-12-01', total: result.total, contingencyPct, stale: false, createdBy: 'u', createdAt: '2026-12-23T10:00:00Z', inputs, result };
  };
  const gw = fakeGateway({
    [`GET /v1/projects/${P}`]: () => ({ body: { id: P, name: 'House', myRole, state: 'active', status: 'designs_generated' } }),
    [`GET /v1/designs/${D}`]: () => {
      const e = evaluate(s.layout, context);
      return { body: { id: D, projectId: P, focus: 'best-match', scores: e.scores, metrics: e.metrics, totalArea: 0, valid: e.validation.valid, context, head: { revision: s.revision, layout: s.layout, validation: e.validation, updatedAt: '' } } };
    },
    [`POST /v1/designs/${D}/commands`]: ({ body }) => {
      s.layout = apply(s.layout, body.command).layout;
      s.sent.push(...(body.command.type === 'batch' && !body.command.label ? body.command.commands : [body.command]));
      return { body: { revision: ++s.revision, inverse: body.command, totalArea: 0, ...evaluate(s.layout, context) } };
    },
    [`GET /v1/designs/${D}/versions`]: () => ({ body: { items: s.versions.slice(-1), nextCursor: null } }),
    [`POST /v1/designs/${D}/versions`]: () => { const v = { id: V, number: s.versions.length + 1, revision: s.revision, layout: s.layout }; s.versions.push(v); return { status: 201, body: v }; },
    [`GET /v1/projects/${P}/estimates/context`]: () => ({ body: { catalog: PLACEHOLDER_CATALOG, userPrices: s.prices, inputs, budget, reqVersionId: V, asOf: '2026-12-23', suggestions: suggestMaterials(PLACEHOLDER_CATALOG, { seismicZone: 'IV' }) } }),
    [`GET /v1/projects/${P}/estimates`]: () => ({ body: { items: [...s.estimates].reverse(), nextCursor: null } }),
    [`POST /v1/projects/${P}/estimates`]: ({ body }) => {
      const e = saved(s.versions.find(v => v.id === body.versionId)!.layout, body.contingencyPct);
      s.estimates.push(e);
      return { status: 201, body: e };
    },
    [`PUT /v1/projects/${P}/prices/cement`]: ({ body }) => { s.prices.cement = body.pricePaise; return { body: { itemId: 'cement', pricePaise: body.pricePaise, note: null, setBy: 'u', setAt: '' } }; },
  });
  return { s, gw, saved };
}
function renderAt(path: string, routes: Record<string, () => { status?: number; body?: unknown }> = {}) {
  if (Object.keys(routes).length) fakeGateway(routes);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/designs/:designId" element={<DesignPage />} /><Route path="/estimates/:estimateId" element={<EstimatePage />} />
    <Route path="/estimates/compare" element={<EstimateComparePage />} />
  </Routes></MemoryRouter></QueryClientProvider>);
}

describe('cost on the design page (FR-EST-12, 16, 17, 27)', () => {
  it('shows the live cost of the plan on screen and updates it as the plan changes', async () => {
    const { s } = backend();
    renderAt(`/designs/${D}`);
    const first = estimate(start, inputs, PLACEHOLDER_CATALOG, { asOf: '2026-12-23', budget, contingencyPct: 10 });
    expect(await screen.findByText(lakh(first.total.likely))).toBeInTheDocument();
    expect(screen.getByText(/Prices of 1 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByText('Within budget')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Cost by stage' })).getByText('Foundation')).toBeInTheDocument();
    expect(screen.getByText(/not a professional quotation/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Edit design' }));
    await user.click(screen.getByRole('button', { name: /^Living/ }));
    const width = screen.getByLabelText('Width');
    await user.clear(width); await user.type(width, '20{Enter}');
    const bigger = estimate(apply(start, { type: 'resizeRoom', roomId: 'hall', x: 5, y: 5, w: 20, d: 16 }).layout, inputs, PLACEHOLDER_CATALOG, { asOf: '2026-12-23', budget, contingencyPct: 10 });
    expect(bigger.total.likely).toBeGreaterThan(first.total.likely);
    expect(screen.getByText(lakh(bigger.total.likely))).toBeInTheDocument();
    await waitFor(() => expect(s.revision).toBe(1), { timeout: 3000 });
  });

  it('saves an estimate of a saved version, saving one first when the plan has changed (FR-EST-24)', async () => {
    const { s } = backend();
    renderAt(`/designs/${D}`);
    const user = userEvent.setup();
    const pct = await screen.findByLabelText('Contingency (%)');
    await user.clear(pct); await user.type(pct, '15');
    await user.click(screen.getByRole('button', { name: 'Save estimate' }));
    const link = await screen.findByRole('link', { name: lakh(s.estimates[0].total.likely) });
    expect(link).toHaveAttribute('href', `/estimates/${s.estimates[0].id}`);
    expect(s.versions).toHaveLength(1);
    expect(s.estimates[0].contingencyPct).toBe(15);
    // Nothing changed since: the same version is priced again, no new version.
    await user.click(screen.getByRole('button', { name: 'Save estimate' }));
    await waitFor(() => expect(s.estimates).toHaveLength(2));
    expect(s.versions).toHaveLength(1);
  });

  it('hides saving from a Viewer but still shows the cost', async () => {
    backend('viewer');
    renderAt(`/designs/${D}`);
    expect(await screen.findByText(/Updates as you edit/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save estimate' })).not.toBeInTheDocument();
  });
});

describe('material suggestions (FR-EST-19..23)', () => {
  it('compares tiers side by side and applies one as an undoable edit', async () => {
    const { s } = backend();
    renderAt(`/designs/${D}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    const roof = await screen.findByRole('table', { name: 'Roof' });
    expect(within(roof).getAllByRole('row')).toHaveLength(4);
    expect(within(roof).getByText(/Reflects heat/)).toBeInTheDocument();
    expect(screen.getByText(/ductile Fe 500D/)).toBeInTheDocument();
    await user.click(within(roof).getByRole('button', { name: /Use Heat-reflective white tile/ }));
    expect(within(roof).getByText('In use')).toBeInTheDocument();
    await user.click(within(screen.getByRole('table', { name: 'Bathroom and kitchen floors' })).getByRole('button', { name: /Use Ceramic tile/ }));
    await waitFor(() => expect(s.sent).toEqual([
      { type: 'setFinish', surface: 'roof', material: 'white-roof-tile' }, { type: 'setFinish', surface: 'floor', roomId: 'bath', material: 'ceramic-tile' },
    ]), { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(within(screen.getByRole('table', { name: 'Bathroom and kitchen floors' })).queryByText('In use')).not.toBeInTheDocument();
  });
});

describe('estimate page (FR-EST-05, 10, 25)', () => {
  it('shows every line with its arithmetic, and lets the Owner enter a price and estimate again', async () => {
    const { s, saved } = backend();
    s.versions.push({ id: V, revision: 0, layout: start });
    const e = saved(start, 10);
    s.estimates.push(e);
    const routes = {
      [`GET /v1/estimates/${e.id}`]: () => ({ body: e }),
      [`GET /v1/projects/${P}`]: () => ({ body: { id: P, name: 'House', myRole: 'owner', state: 'active', status: 'designs_generated' } }),
      [`GET /v1/projects/${P}/estimates/context`]: () => ({ body: { catalog: PLACEHOLDER_CATALOG, userPrices: s.prices, inputs, budget, reqVersionId: V, asOf: '2026-12-23', suggestions: { finishes: [], site: [], advisory: '' } } }),
      [`PUT /v1/projects/${P}/prices/cement`]: ({ body }: { body: { pricePaise: number } }) => { s.prices.cement = body.pricePaise; return { body: {} }; },
      [`POST /v1/projects/${P}/estimates`]: () => { const n = saved(start, 10); s.estimates.push(n); return { status: 201, body: n }; },
    };
    renderAt(`/estimates/${e.id}`, routes as never);
    expect(await screen.findByRole('heading', { name: 'Cost estimate' })).toBeInTheDocument();
    expect(screen.getByText(/not a professional quotation/)).toBeInTheDocument();
    expect(screen.getByText('Foundation (advisory)')).toBeInTheDocument();
    const masonry = screen.getAllByRole('row').find(r => /Burnt clay bricks/.test(r.textContent ?? ''))!;
    expect(within(masonry).getByText(/bricks\/m³/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: /Use my price for Cement/ }))[0]);
    await user.type(screen.getByLabelText(/Your price per unit/), '450');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.prices).toEqual({ cement: 45000 }));
    await user.click(screen.getByRole('button', { name: 'Estimate again with current prices' }));
    await waitFor(() => expect(s.estimates).toHaveLength(2));
    expect(s.estimates[1].result.userPricedItems).toEqual(['cement']);
  });

  it('marks old prices', async () => {
    const { saved } = backend('viewer');
    const e = { ...saved(start, 10), stale: true };
    renderAt(`/estimates/${e.id}`, { [`GET /v1/estimates/${e.id}`]: () => ({ body: e }) });
    expect(await screen.findByText(/more than 90 days old/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Use my price/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText('How')[0]);
  });
});

describe('compare two estimates (FR-EST-26)', () => {
  it('opens from an estimate and puts each difference down to the design, prices or contingency', async () => {
    const { s, saved } = backend();
    const first = { ...saved(start, 10), createdAt: '2026-12-23T10:00:00Z' };
    const bigger = apply(start, { type: 'resizeRoom', roomId: 'hall', x: 5, y: 5, w: 14, d: 16 }).layout;
    s.prices.cement = 60000;
    const second = { ...saved(bigger, 15), createdAt: '2026-12-24T09:00:00Z' };
    s.estimates.push(first, second);
    renderAt(`/estimates/${second.id}`, {
      [`GET /v1/estimates/${first.id}`]: () => ({ body: first }),
      [`GET /v1/estimates/${second.id}`]: () => ({ body: second }),
      [`GET /v1/projects/${P}`]: () => ({ body: { id: P, name: 'House', myRole: 'viewer', state: 'active', status: 'designs_generated' } }),
      [`GET /v1/projects/${P}/estimates`]: () => ({ body: { items: [second, first], nextCursor: null } }),
    });
    const user = userEvent.setup();
    const pick = await screen.findByLabelText('Compare with');
    expect(within(pick).getAllByRole('option')).toHaveLength(1); // not itself
    await user.click(screen.getByRole('button', { name: 'Compare' }));

    expect(await screen.findByRole('heading', { name: 'Compare estimates' })).toBeInTheDocument();
    const c = compareEstimates({ result: first.result, inputs }, { result: second.result, inputs });
    expect(c.design).toBeGreaterThan(0);
    expect(c.price).toBeGreaterThan(0);
    const why = screen.getByRole('heading', { name: 'Why it changed' }).closest('section, div.card, .card')!;
    expect(within(why as HTMLElement).getByText(`${signed(c.change)} likely cost`)).toBeInTheDocument();
    expect(within(why as HTMLElement).getByText('Design and site changes').nextElementSibling).toHaveTextContent(signed(c.design));
    expect(within(why as HTMLElement).getByText('Price changes').nextElementSibling).toHaveTextContent(signed(c.price));
    expect(within(why as HTMLElement).getByText('Contingency setting').nextElementSibling).toHaveTextContent(signed(c.contingency));
    expect(screen.getByText(/^Contingency: 10%, then 15%/)).toBeInTheDocument();
    expect(screen.getByText('Your own prices differ between the two, which counts as a price change.')).toBeInTheDocument();
    const cement = screen.getAllByRole('row').find(r => /^Cement/.test(r.querySelector('th')?.textContent ?? '') && /→/.test(r.textContent ?? ''))!;
    expect(cement).toBeDefined();
    // Swapping the order in the address still shows the earlier one as "before".
  });

  it('keeps the earlier estimate as "before" whichever way round the link is, and says when designs differ', async () => {
    const { saved } = backend('viewer');
    const a = { ...saved(start, 10), createdAt: '2026-12-20T10:00:00Z' };
    const b = { ...saved(start, 10), designId: '44444444-4444-4444-8444-444444444444', createdAt: '2026-12-22T10:00:00Z' };
    renderAt(`/estimates/compare?from=${b.id}&to=${a.id}`, {
      [`GET /v1/estimates/${a.id}`]: () => ({ body: a }),
      [`GET /v1/estimates/${b.id}`]: () => ({ body: b }),
    });
    expect(await screen.findByText(/two different designs/)).toBeInTheDocument();
    const before = screen.getByRole('heading', { name: 'Before' }).parentElement!;
    expect(within(before).getByRole('link', { name: 'open' })).toHaveAttribute('href', `/estimates/${a.id}`);
    expect(screen.getByText('No change in the likely cost')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'What changed, line by line' })).not.toBeInTheDocument();
  });
});
