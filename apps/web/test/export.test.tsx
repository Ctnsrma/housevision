import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { Layout } from '@housevision/design-engine';
import { formatsFor } from '../src/entities/export';
import { useSession } from '../src/shared/api';
import { ExportPanel } from '../src/widgets/ExportPanel';
import { SharingPanel } from '../src/widgets/SharingPanel';
import { SharedPage } from '../src/pages/SharedPage';
import { fakeGateway, tokens } from './fake-gateway';

const wrap = (ui: ReactNode, path = '/') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
  </QueryClientProvider>,
);
const P = 'p1', D = 'd1';
const VERSIONS = { items: [
  { id: 'v2', designId: D, number: 2, label: 'Final', valid: true, hardViolations: 0, source: 'saved', revision: 4, createdBy: 'u1', createdAt: '2026-12-27T10:00:00Z', approvedAt: '2026-12-27T12:00:00Z' },
  { id: 'v1', designId: D, number: 1, label: null, valid: true, hardViolations: 0, source: 'generated', revision: 0, createdBy: null, createdAt: '2026-12-26T10:00:00Z', approvedAt: null },
], nextCursor: null };
const job = (over: object = {}) => ({
  id: 'e1', projectId: P, designId: D, versionId: 'v2', versionNumber: 2, format: 'pdf_plan', options: { paper: 'A4' }, status: 'queued', error: null,
  fileName: null, sizeBytes: null, watermarked: false, createdAt: '2026-12-28T10:00:00Z', readyAt: null, deleteAt: null, downloadUrl: null, linkExpiresAt: null, ...over,
});
const layout: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{ level: 0, rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 12, d: 16 }], openings: [] }],
};

beforeEach(() => { useSession.getState().setTokens(tokens(1)); });
afterEach(() => { document.head.querySelectorAll('meta[name=robots]').forEach(m => m.remove()); });

describe('export formats by role (ROLES.md 4.3, FR-EXP-25)', () => {
  it('offers nothing to viewers and the design data to the Owner only', () => {
    expect(formatsFor('viewer')).toEqual([]);
    expect(formatsFor('technician')).not.toContain('json');
    expect(formatsFor('owner')).toContain('json');
  });
});

describe('export panel (FR-EXP-13..21)', () => {
  it('asks for an export of the newest saved version, waits, then offers the download', async () => {
    let polls = 0;
    const { calls } = fakeGateway({
      [`GET /v1/designs/${D}/versions`]: () => ({ body: VERSIONS }),
      'POST /v1/exports': () => ({ status: 202, body: job() }),
      'GET /v1/exports/e1': () => ({ body: ++polls < 2 ? job() : job({ status: 'ready', fileName: 'House-v2-plans.pdf', downloadUrl: 'https://hv.example/v1/exports/e1/file?expires=1&sig=s', watermarked: true }) }),
    });
    wrap(<ExportPanel projectId={P} designId={D} role="architect" />);
    await userEvent.selectOptions(await screen.findByLabelText('Paper'), 'A4');
    expect(screen.queryByRole('option', { name: /design data/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(calls.find(c => c.method === 'POST')?.body).toEqual({ designId: D, versionId: 'v2', format: 'pdf_plan', paper: 'A4' });
    const link = await screen.findByRole('link', { name: 'Download House-v2-plans.pdf' }, { timeout: 4000 });
    expect(link).toHaveAttribute('href', 'https://hv.example/v1/exports/e1/file?expires=1&sig=s');
    expect(screen.getByText(/watermarked on the free plan/i)).toBeInTheDocument();
  });

  it("shows the server's reason, such as the Owner's plan", async () => {
    fakeGateway({
      [`GET /v1/designs/${D}/versions`]: () => ({ body: VERSIONS }),
      'POST /v1/exports': () => ({ status: 409, body: { type: 'https://housevision.dev/problems/plan-limit', title: 'Plan limit reached', status: 409, detail: "the project Owner's plan does not include DXF drawings" } }),
    });
    wrap(<ExportPanel projectId={P} designId={D} role="owner" />);
    await userEvent.selectOptions(await screen.findByLabelText('File'), 'dxf');
    expect(screen.queryByLabelText('Paper')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Version'), 'v1');
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByText(/does not include DXF drawings/)).toBeInTheDocument();
  });

  it('is not shown to viewers, and asks for a saved version first', async () => {
    fakeGateway({ [`GET /v1/designs/${D}/versions`]: () => ({ body: { items: [], nextCursor: null } }) });
    const { container } = wrap(<ExportPanel projectId={P} designId={D} role="viewer" />);
    expect(container).toBeEmptyDOMElement();
    wrap(<ExportPanel projectId={P} designId={D} role="owner" />);
    expect(await screen.findByText(/save a version first/i)).toBeInTheDocument();
  });
});

describe('sharing tab (FR-EXP-01..10, 20..22)', () => {
  it("lists the user's exports and lets the Owner make, copy and revoke share links", async () => {
    const links = [{ id: 'l1', versionMode: 'latest_approved', versionId: null, shows: { model3d: true, plans2d: false, estimate: false, siteAnalysis: false }, expiresAt: null, createdAt: '2026-12-20T10:00:00Z', viewCount: 3 }];
    const { calls } = fakeGateway({
      [`GET /v1/exports?projectId=${P}`]: () => ({ body: { items: [
        job({ status: 'ready', format: 'gltf', fileName: 'm.gltf', sizeBytes: 74_000, downloadUrl: 'https://hv.example/f', deleteAt: '2027-01-04T10:00:00Z' }),
        job({ id: 'e2', status: 'deleted', format: 'json' }),
      ] } }),
      [`GET /v1/projects/${P}/share-links`]: () => ({ body: { items: links } }),
      [`POST /v1/projects/${P}/share-links`]: () => ({ status: 201, body: { ...links[0], id: 'l2', token: 'TOKEN_abc' } }),
      'DELETE /v1/share-links/l1': () => ({ status: 204 }),
    });
    wrap(<SharingPanel projectId={P} isOwner />);
    expect(await screen.findByRole('link', { name: 'Download' })).toHaveAttribute('href', 'https://hv.example/f');
    expect(screen.getByText(/72 KB/)).toBeInTheDocument();
    expect(screen.getByText(/deleted after 7 days/i)).toBeInTheDocument();
    expect(await screen.findByText(/3 views/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: '2D plans' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(calls.find(c => c.method === 'POST')?.body).toEqual({ versionMode: 'latest_approved', shows: { model3d: true, plans2d: false, estimate: false, siteAnalysis: false }, expiresAt: null });
    expect(await screen.findByLabelText('Share link')).toHaveValue(`${window.location.origin}/s/TOKEN_abc`);

    const row = screen.getByText(/3 views/).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(calls.some(c => c.method === 'DELETE' && c.path === '/v1/share-links/l1')).toBe(true));
  });

  it('tells members other than the Owner that only the Owner shares', async () => {
    fakeGateway({ [`GET /v1/exports?projectId=${P}`]: () => ({ body: { items: [] } }) });
    wrap(<SharingPanel projectId={P} isOwner={false} />);
    expect(await screen.findByText(/only the owner can share/i)).toBeInTheDocument();
    expect(await screen.findByText(/none yet/i)).toBeInTheDocument();
  });
});

describe('guest view of a share link (FR-EXP-01..09)', () => {
  const page = (token: string) => wrap(<Routes><Route path="/s/:token" element={<SharedPage />} /></Routes>, `/s/${token}`);

  it('shows the plans the Owner chose, without signing in, and keeps the page out of search engines', async () => {
    useSession.getState().clear?.();
    const { calls } = fakeGateway({
      'GET /v1/shared/tok1/design': () => ({ body: {
        projectName: 'Sunrise', region: 'IN-PB-LDH', versionMode: 'latest_approved', shows: { model3d: false, plans2d: true, estimate: false, siteAnalysis: false },
        version: { number: 2, label: 'Final', approvedAt: '2026-12-27T12:00:00Z', createdAt: '2026-12-27T10:00:00Z' }, layout,
      } }),
    });
    page('tok1');
    expect(await screen.findByRole('heading', { name: 'Sunrise' })).toBeInTheDocument();
    expect(screen.getByText(/design version 2, final, approved/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ground floor' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '3D model' })).toBeNull();
    expect(screen.getByText(/not for construction/i)).toBeInTheDocument();
    expect(document.head.querySelector('meta[name=robots]')).toHaveAttribute('content', 'noindex, nofollow');
    expect(calls[0].headers.authorization).toBeUndefined();
  });

  it('says so when the link is revoked or expired', async () => {
    fakeGateway({
      'GET /v1/shared/gone/design': () => ({ status: 404, body: { title: 'Not found', status: 404, detail: 'this link is invalid, expired or revoked' } }),
    });
    page('gone');
    expect(await screen.findByText('This link does not work')).toBeInTheDocument();
  });

  it('explains a link with nothing approved yet', async () => {
    fakeGateway({
      'GET /v1/shared/early/design': () => ({ body: { projectName: 'Sunrise', region: 'IN', versionMode: 'latest_approved', shows: { model3d: true, plans2d: true, estimate: false, siteAnalysis: false }, version: null, layout: null } }),
    });
    page('early');
    expect(await screen.findByText(/no version has been approved yet/i)).toBeInTheDocument();
  });
});
