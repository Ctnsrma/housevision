import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Layout } from '@housevision/design-engine';
import Viewer3D, { presetCamera } from '../src/widgets/Viewer3D';
import { buildModel } from '../src/entities/design/model3d';
import { DesignPage } from '../src/pages/DesignPage';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const layout: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'living',
  floors: [{ level: 0, rooms: [{ id: 'living', type: 'living_dining', x: 3, y: 5, w: 14, d: 16 }], openings: [] }],
};

describe('3D viewer', () => {
  it('frames the plot from each preset and looks at its middle', () => {
    const m = buildModel(layout);
    const iso = presetCamera('3d', m), top = presetCamera('top', m), front = presetCamera('front', m);
    expect(iso.target[0]).toBe(15);
    expect(iso.target[2]).toBe(-20);
    expect(top.position[1]).toBeGreaterThan(m.bounds.max[1]);
    expect(front.position[2]).toBeGreaterThan(0); // in front of the road side
    expect(front.position[0]).toBe(15);
  });

  it('has rear, left and right presets on the matching sides of the plot (FR-EDT-03)', () => {
    const m = buildModel(layout);
    expect(presetCamera('rear', m).position[2]).toBeLessThan(m.bounds.min[2]);
    expect(presetCamera('left', m).position[0]).toBeLessThan(m.bounds.min[0]);
    expect(presetCamera('right', m).position[0]).toBeGreaterThan(m.bounds.max[0]);
    for (const p of ['rear', 'left', 'right'] as const) expect(presetCamera(p, m).target).toEqual(presetCamera('3d', m).target);
  });

  it('falls back to the 2D plan when WebGL is not available (jsdom has none)', () => {
    render(<Viewer3D layout={layout} />);
    expect(screen.getByRole('status')).toHaveTextContent(/cannot show 3D/);
    expect(screen.getByRole('img', { name: /Floor plan/ })).toBeInTheDocument();
  });

  it('opens from the design page 3D tab, loading the viewer on demand', async () => {
    useSession.getState().setTokens(tokens(1));
    const D = '22222222-2222-4222-8222-222222222222';
    fakeGateway({
      [`GET /v1/designs/${D}`]: () => ({ body: {
        id: D, projectId: 'p', designRequestId: 'r', reqVersionId: 'v', rank: 1, focus: 'best-match', bestMatch: true, scores: null,
        totalArea: 224, valid: true, outdated: false, selected: false, createdAt: '',
        context: { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 }, 
        head: { revision: 0, layout, validation: { valid: true, violations: [] }, updatedAt: '' }, metrics: { daylight: { summer: 0.5, winter: 0.5 } },
      } }),
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/designs/${D}`]}><Routes><Route path="/designs/:designId" element={<DesignPage />} /></Routes></MemoryRouter></QueryClientProvider>);
    await userEvent.setup().click(await screen.findByRole('tab', { name: '3D' }));
    expect(await screen.findByText(/cannot show 3D/)).toBeInTheDocument();
  });
});
