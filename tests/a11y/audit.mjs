#!/usr/bin/env node
/* global document, window, getComputedStyle, requestAnimationFrame -- used inside page.evaluate, which runs in the browser */
// Accessibility audit (ADR-037, NFR-USE-01/02/03): axe-core's WCAG 2.1 A and AA rules on every page of the web app in a
// real browser, at a desktop and a phone width, plus keyboard checks axe cannot do. The 3D canvas is out of scope
// (NFR-USE-01 covers the interface outside it; the 2D plan and the text summary are its alternatives, NFR-USE-02).
//
//   node tests/a11y/audit.mjs     # against the demo stack; env BASE (http://localhost:18080), MAIL (Mailpit API),
//                                 # A11Y_CHANNEL (chrome; msedge also works), HEADED=1 to watch
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { REQUIREMENTS } from '../load/seed.mjs';
import { BASE, PASSWORD, ok, signUp, until, log } from '../security/lib.mjs';
import { focusProblems, summarize } from './checks.mjs';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
// The phone width is 320 px for WCAG 1.4.10 reflow, which also covers NFR-USE-03's 360.
export const VIEWPORTS = { desktop: { width: 1280, height: 800 }, phone: { width: 320, height: 740 } };

export async function build() {
  log('setting up: an Owner with a project, designs, a version, two estimates and a share link');
  const A = await signUp('Asha Audit');
  const t = A.token;
  const P = (await ok('POST', '/v1/projects', { token: t, body: { name: 'Accessible house', region: 'IN-PB-LDH' } })).id;
  await ok('POST', `/v1/projects/${P}/requirements`, { token: t, body: { document: REQUIREMENTS, complete: true } });
  await ok('PUT', `/v1/projects/${P}/site`, { token: t, body: { northDeg: 0, roadSides: ['front'] } });
  const run = await ok('POST', `/v1/projects/${P}/design-requests`, { token: t, body: { seed: 7 } });
  await until('designs', async () => (await ok('GET', `/v1/design-requests/${run.id}`, { token: t })).status === 'completed');
  const D = (await ok('GET', `/v1/projects/${P}/designs`, { token: t })).items[0].id;
  await ok('PUT', `/v1/projects/${P}/selected-design`, { token: t, body: { designId: D } });
  const V = (await ok('POST', `/v1/designs/${D}/versions`, { token: t, body: { label: 'First' } })).id;
  const E1 = (await ok('POST', `/v1/projects/${P}/estimates`, { token: t, body: { designId: D, versionId: V } })).id;
  const E2 = (await ok('POST', `/v1/projects/${P}/estimates`, { token: t, body: { designId: D, versionId: V } })).id;
  // Approved, so the guest view shows the plans and the 3D model rather than "not approved yet".
  const R = (await ok('POST', `/v1/projects/${P}/reviews`, { token: t, body: { designId: D, versionId: V, reviewers: [] } })).id;
  await ok('POST', `/v1/reviews/${R}/decisions`, { token: t, body: { decision: 'approve' } });
  const share = (await ok('POST', `/v1/projects/${P}/share-links`, { token: t, body: {} })).token;
  await until('the shared view to show the approved version', async () => (await ok('GET', `/v1/shared/${share}/design`, {}, [200, 404]))?.version, 60_000);
  const order = await ok('POST', '/v1/billing/checkout', { token: t, body: { planId: 'pro', period: 'monthly' } });
  const providerOrderId = order.checkoutUrl.replace(/\/+$/, '').split('/').pop().split('?')[0];
  return { A, P, D, V, E1, E2, share, providerOrderId };
}

/** Every page, with what to do on it before the scan; `as` is who visits it. */
export function pages(w) {
  return [
    { name: 'landing', as: 'guest', path: '/' },
    { name: 'sign in', as: 'guest', path: '/login' },
    { name: 'sign in, wrong password', as: 'guest', path: '/login', act: async p => {
      // A made-up account, so the Owner's own sign-ins stay under the 5-a-minute limit (NFR-SEC-09).
      await p.getByLabel('Email').fill('nobody@example.test'); await p.getByLabel('Password').fill('not the password');
      await p.getByRole('button', { name: /sign in/i }).click(); await p.getByRole('alert').first().waitFor();
    } },
    { name: 'register', as: 'guest', path: '/register' },
    { name: 'register, every field wrong', as: 'guest', path: '/register', act: async p => {
      await p.getByRole('button', { name: /create account/i }).click(); await p.waitForTimeout(300);
    } },
    { name: 'forgot password', as: 'guest', path: '/forgot-password' },
    { name: 'reset password', as: 'guest', path: '/reset-password?token=made-up' },
    { name: 'verify email, bad link', as: 'guest', path: '/verify-email?token=made-up' },
    { name: 'unsubscribe, bad link', as: 'guest', path: '/unsubscribe?token=made-up' },
    { name: 'shared design (guest view)', as: 'guest', path: `/s/${w.share}` },
    { name: 'projects', as: 'owner', path: '/projects' },
    { name: 'project', as: 'owner', path: `/projects/${w.P}` },
    { name: 'design editor', as: 'owner', path: `/designs/${w.D}` },
    { name: 'estimate', as: 'owner', path: `/estimates/${w.E1}` },
    { name: 'estimate comparison', as: 'owner', path: `/estimates/compare?from=${w.E1}&to=${w.E2}` },
    { name: 'account', as: 'owner', path: '/account' },
    { name: 'notifications', as: 'owner', path: '/notifications' },
    { name: 'billing', as: 'owner', path: '/billing' },
    { name: 'sandbox checkout', as: 'owner', path: `/billing/checkout/${w.providerOrderId}` },
    { name: 'admin, not an admin', as: 'owner', path: '/admin' },
    { name: 'page not found', as: 'owner', path: '/no-such-page' },
  ];
}

export async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  // Every page renders into main#main; spinners (.spinner, role=status) say what they still wait for.
  await page.waitForFunction(() => document.querySelector('#main') && !document.querySelector('.spinner'), null, { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(400);
}

async function axe(page) {
  // The app's CSP rightly refuses inline scripts; the audit's browser contexts bypass it to load axe.
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ content: AXE });
  return page.evaluate(() => window.axe.run({ exclude: [['canvas']] }, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    resultTypes: ['violations'],
  }).then(r => r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map(n => ({ target: n.html.slice(0, 140), summary: n.failureSummary })) }))));
}

/** Through the real form. Sign-in is limited per account and per address (NFR-SEC-09), so a "too many" answer waits. */
export async function signIn(page, w, tries = 4) {
  await page.goto(BASE + '/login');
  await page.getByLabel('Email').fill(w.A.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  try { await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15_000 }); return; }
  catch (e) {
    const said = (await page.getByRole('alert').allTextContents().catch(() => [])).join(' ');
    if (tries > 1 && /too many|try again/i.test(said)) { log(`  sign-in: "${said}"; waiting a minute`); await page.waitForTimeout(61_000); return signIn(page, w, tries - 1); }
    throw new Error(`sign-in did not leave /login; the page says: ${said || '(nothing)'}`, { cause: e });
  }
}

/** Tab through the page from the top: every stop must show where focus is, and focus must never get lost or stuck. */
export async function tabWalk(page, max = 60) {
  // Put the browser's Tab starting point at the very top: focus a throwaway first element, then remove it.
  await page.evaluate(() => {
    const start = document.createElement('div'); start.tabIndex = -1;
    document.body.prepend(start); start.focus(); start.remove(); window.scrollTo(0, 0);
  });
  // Chrome moves the Tab starting point at its next rendering step; pressing Tab sooner starts from the wrong place.
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const stops = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(), text: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().slice(0, 40),
        outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none',
        visible: r.width > 0 && r.height > 0, inCanvas: !!el.closest('canvas'), key: el.outerHTML.slice(0, 120),
      };
    });
    if (!s) break;
    if (stops.length && stops[0].key === s.key) break; // wrapped round
    stops.push(s);
  }
  return stops;
}

/** Keyboard problems on the page as it is. A walk that finds some is repeated once in a fresh tab of the same
 *  browser session: a page left in an odd state by earlier steps is not reported, while a real problem shows twice. */
async function keyboard(page, pg) {
  const walk = async p => {
    const stops = await tabWalk(p);
    if (process.env.A11Y_DEBUG) log(`    tab: ${stops.map(x => x.text).join(' | ')}`);
    const controls = await p.locator('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])').count();
    return focusProblems(stops, { signedIn: pg.as === 'owner', controls });
  };
  const first = await walk(page);
  if (!first.length || pg.act) return first;
  const fresh = await page.context().newPage();
  try { await fresh.goto(BASE + pg.path); await settle(fresh); return await walk(fresh); }
  finally { await fresh.close(); }
}

// Where the run is, for the watchdog's message: a hang names its page and step.
let at = 'setting up';

async function main() {
  const t0 = Date.now();
  const w = await build();
  const browser = await chromium.launch({ channel: process.env.A11Y_CHANNEL ?? 'chrome', headless: !process.env.HEADED });
  const findings = [];
  try {
    for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
      const guest = await browser.newContext({ viewport, reducedMotion: 'reduce', bypassCSP: true });
      const owner = await browser.newContext({ viewport, reducedMotion: 'reduce', bypassCSP: true });
      const ownerPage = await owner.newPage();
      await signIn(ownerPage, w);
      for (const pg of pages(w)) {
        const step = s => { at = `${vpName} ${pg.name}: ${s}`; };
        step('open');
        const page = pg.as === 'owner' ? ownerPage : await guest.newPage();
        await page.goto(BASE + pg.path);
        step('settle'); await settle(page);
        if (pg.act) { step('act'); await pg.act(page); await settle(page); }
        // A signed-in page that shows the sign-in form would be audited as the wrong page; it is a finding of its own.
        if (pg.as === 'owner' && new URL(page.url()).pathname === '/login') {
          findings.push({ page: pg.name, viewport: vpName, id: 'signed-out', impact: 'critical', help: 'the Owner was sent to the sign-in page while signed in', nodes: [] });
          await signIn(page, w);
          continue;
        }
        step('axe'); const violations = await axe(page);
        for (const v of violations) findings.push({ page: pg.name, viewport: vpName, ...v });
        // Keyboard (desktop only; the phone width is about reflow).
        step('keyboard');
        if (vpName === 'desktop') for (const f of await keyboard(page, pg)) findings.push({ page: pg.name, viewport: vpName, id: 'keyboard', impact: 'serious', help: f, nodes: [] });
        // WCAG 1.4.10 reflow: nothing scrolls sideways at 360 px except the plan and tables that scroll inside themselves.
        if (vpName === 'phone') {
          step('reflow');
          const { wide, culprits } = await page.evaluate(() => {
            const W = document.documentElement.clientWidth;
            const over = e => e.getBoundingClientRect().right > W + 1 && !e.closest('.table-wrap, canvas, .plan-scroll');
            // The innermost elements that stick out: the ones to fix.
            const culprits = [...document.querySelectorAll('#root *')].filter(e => over(e) && ![...e.children].some(over))
              .slice(0, 5).map(e => ({ target: `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''} "${(e.textContent ?? '').trim().slice(0, 40)}"` }));
            return { wide: document.documentElement.scrollWidth - W, culprits };
          });
          if (wide > 1) findings.push({ page: pg.name, viewport: vpName, id: 'reflow', impact: 'serious', help: `the page scrolls sideways at ${viewport.width}px wide (WCAG 1.4.10)`, nodes: culprits });
        }
        log(`  ${vpName.padEnd(7)} ${pg.name}: ${violations.length ? violations.map(v => v.id).join(', ') : 'ok'}`);
        step('close'); if (pg.as === 'guest') await page.close();
      }
      await guest.close(); await owner.close();
    }
  } finally { await browser.close(); }
  log('\n' + summarize(findings));
  // In GitHub Actions, each finding also becomes an annotation, readable on the run page without opening the log.
  if (process.env.GITHUB_ACTIONS) for (const f of findings.slice(0, 20)) {
    const text = `${f.viewport} ${f.page}: ${f.id} (${f.impact}) ${f.help} ${f.nodes.slice(0, 2).map(n => n.target).join(' ; ')}`;
    log(`::error title=Accessibility audit::${text.replace(/%/g, '%25').replace(/\r?\n/g, ' ')}`);
  }
  log(`${findings.length ? `${findings.length} FINDING(S)` : 'no findings'} in ${Math.round((Date.now() - t0) / 1000)} s`);
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1]?.endsWith('audit.mjs')) {
  // page.evaluate has no timeout of its own: a stuck page fails the run instead of hanging it.
  setTimeout(() => { log(`${process.env.GITHUB_ACTIONS ? '::error title=Accessibility audit::' : ''}audit failed: no result in 15 minutes; stuck at ${at}`); process.exit(2); }, 15 * 60_000).unref();
  main().catch(e => { log(`${process.env.GITHUB_ACTIONS ? '::error title=Accessibility audit::' : ''}audit failed: ${String(e.message).split('\n')[0]}`); log(e.stack); process.exit(2); });
}
