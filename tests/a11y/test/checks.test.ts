import { describe, it, expect } from 'vitest';
// @ts-expect-error plain ESM script without types
import { focusProblems, summarize } from '../checks.mjs';
// @ts-expect-error plain ESM script without types
import { pages, VIEWPORTS } from '../audit.mjs';

const stop = (over: object = {}) => ({ tag: 'a', text: 'Projects', outline: true, shadow: false, visible: true, key: '<a href="/projects">', ...over });

describe('keyboard checks (ADR-037)', () => {
  it('passes a page whose first stop is the skip link and whose stops all show focus', () => {
    expect(focusProblems([stop({ text: 'Skip to content' }), stop(), stop({ outline: false, shadow: true })], { signedIn: true })).toEqual([]);
  });
  it('asks for a skip link only behind the header', () => {
    expect(focusProblems([stop()], { signedIn: false })).toEqual([]);
    expect(focusProblems([stop()], { signedIn: true })[0]).toMatch(/not a skip link/);
  });
  it('reports invisible focus, zero-size stops and pages with nothing to focus', () => {
    expect(focusProblems([stop({ outline: false })], { signedIn: false })[0]).toMatch(/no visible focus/);
    expect(focusProblems([stop({ visible: false })], { signedIn: false })[0]).toMatch(/no size/);
    expect(focusProblems([], { signedIn: false, controls: 3 })[0]).toMatch(/Tab reaches none/);
    expect(focusProblems([], { signedIn: false, controls: 0 })).toEqual([]);
  });
});

describe('report', () => {
  it('groups a problem across pages and puts the worst first', () => {
    const f = (page: string, id: string, impact: string) => ({ page, viewport: 'desktop', id, impact, help: id, nodes: [{ target: '#x' }] });
    const out = summarize([f('a', 'region', 'moderate'), f('b', 'color-contrast', 'serious'), f('c', 'color-contrast', 'serious')]);
    expect(out.indexOf('color-contrast')).toBeLessThan(out.indexOf('region'));
    expect(out).toContain('on: b (desktop); c (desktop)');
  });
});

describe('coverage', () => {
  it('audits every route in the app at a phone and a desktop width', () => {
    const w = { A: { email: 'a@b' }, P: 'p', D: 'd', E1: 'e1', E2: 'e2', share: 's', providerOrderId: 'o' };
    const paths = pages(w).map((p: { path: string }) => p.path.split('?')[0]);
    for (const route of ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/unsubscribe', '/s/s', '/projects',
      '/projects/p', '/designs/d', '/estimates/e1', '/estimates/compare', '/account', '/notifications', '/billing', '/billing/checkout/o', '/admin'])
      expect(paths).toContain(route);
    expect(VIEWPORTS.phone.width).toBeLessThanOrEqual(320); // WCAG 1.4.10, stricter than NFR-USE-03's 360
  });
});
