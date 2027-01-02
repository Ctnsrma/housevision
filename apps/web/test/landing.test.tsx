import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { designChecks, validate, type Layout } from '@housevision/design-engine';
import { AppRoutes } from '../src/app/App';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';
import hero from '../src/pages/landing/hero-layout.json';

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></QueryClientProvider>);
}
const me = { id: 'u', name: 'Asha', email: 'a@example.com', emailVerified: true, accountType: 'homeowner', roles: ['user'], createdAt: '2026-12-01T00:00:00Z' };

describe('landing page', () => {
  it('greets visitors at / with the pitch, the ways in and the placeholder notice', async () => {
    useSession.getState().clear();
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: /from an empty plot to a home you can walk through/i })).toBeInTheDocument();
    const main = screen.getByRole('main');
    const start = within(main).getAllByRole('link', { name: /start/i });
    expect(start.length).toBeGreaterThan(0);
    for (const l of start) expect(l).toHaveAttribute('href', '/register');
    expect(screen.getAllByRole('link', { name: /sign in|i have an account/i })[0]).toHaveAttribute('href', '/login');
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
    // The numbers shown are the measured ones (docs/reports/EVALUATION.md), and the rules are labelled placeholders.
    expect(screen.getByText('designs valid in testing')).toBeInTheDocument();
    expect(screen.getByText(/illustrative placeholders/)).toBeInTheDocument();
    // Without WebGL (jsdom) there is no canvas; the page works without it.
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('takes people who are signed in straight to their projects', async () => {
    useSession.getState().setTokens(tokens(1));
    fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      'GET /v1/projects': () => ({ body: { items: [], nextCursor: null } }),
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument();
  });

  it('shows a real design: the hero house passes every hard rule', () => {
    const layout = (hero as { layout: Layout }).layout;
    // The request the script made (scripts/hero-layout.ts): 3BHK, parking, puja, G+1 on 30 x 50, rule set IN-PB@1.
    const { rules, options } = designChecks({
      requirement: {
        plot: { width: 30, depth: 50 }, builtUpArea: 1800, floors: 2, budgetPaise: 100_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
        rooms: { bedrooms: 3, bathrooms: 3, kitchens: 1, attachedBathrooms: 2, livingDining: 'separate', parkingSlots: 1, extras: ['puja'], minSizes: {}, floorPlacements: [] },
      },
      rules: {
        setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
        minRoomArea: { bedroom: 100, guest: 100, living: 120, dining: 80, living_dining: 160, kitchen: 50, bathroom: 30, puja: 16, study: 64, store: 25, balcony: 30, utility: 25, stair: 40 },
        circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35, minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000 },
      },
      site: { northDeg: 0, roadSides: ['front'] },
    });
    expect(validate(layout, rules, options).violations).toEqual([]);
    expect(layout.floors).toHaveLength(2);
  });
});
