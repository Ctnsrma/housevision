#!/usr/bin/env node
// Screenshots of the web app's main pages, for review, the report and the viva (not a test).
//   node tests/a11y/screens.mjs <out dir> [--phone]     # against the demo stack (BASE, MAIL as for audit.mjs)
// It sets up its own Owner, project, designs and estimates through the public API, like the audit.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { BASE, log } from '../security/lib.mjs';
import { build, settle, signIn } from './audit.mjs';

const out = process.argv[2];
if (!out) { console.error('usage: node tests/a11y/screens.mjs <out dir> [--phone]'); process.exit(2); }
const phone = process.argv.includes('--phone');
mkdirSync(out, { recursive: true });
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };

const w = await build();
const browser = await chromium.launch({ channel: process.env.A11Y_CHANNEL ?? 'chrome' });
try {
  const guest = await browser.newContext({ viewport, bypassCSP: false });
  const shots = [['landing', '/'], ['sign-in', '/login'], ['register', '/register'], ['shared', `/s/${w.share}`]];
  for (const [name, path] of shots) {
    const p = await guest.newPage(); await p.goto(BASE + path); await settle(p);
    if (name === 'landing') await p.waitForTimeout(2500);   // let the 3D house appear
    await p.screenshot({ path: join(out, `${name}.png`), fullPage: name !== 'landing' });
    if (name === 'landing') await p.screenshot({ path: join(out, 'landing-full.png'), fullPage: true });
    log(`  ${name}`); await p.close();
  }
  const owner = await browser.newContext({ viewport });
  const page = await owner.newPage();
  await signIn(page, w);
  const inside = [['projects', '/projects'], ['project', `/projects/${w.P}`], ['design', `/designs/${w.D}`], ['estimate', `/estimates/${w.E1}`],
    ['compare', `/estimates/compare?from=${w.E1}&to=${w.E2}`], ['billing', '/billing'], ['account', '/account'], ['notifications', '/notifications']];
  for (const [name, path] of inside) {
    await page.goto(BASE + path); await settle(page);
    if (name === 'design') await page.waitForTimeout(1500);
    await page.screenshot({ path: join(out, `${name}.png`), fullPage: true });
    log(`  ${name}`);
  }
} finally { await browser.close(); }
log(`screenshots in ${out}`);
