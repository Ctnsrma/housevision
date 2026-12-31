// Pure checks behind the audit (ADR-037), kept apart so they are unit-tested.

/**
 * Problems with one Tab walk from the top of a page. Each stop: { tag, text, outline, shadow, visible, key }.
 * `controls` counts the page's focusable elements: a page of plain text needs no Tab stops.
 * WCAG 2.4.1 (a way past the header), 2.4.7 (focus visible), 2.1.1 (something is reachable at all).
 */
export function focusProblems(stops, { signedIn, controls = 1 }) {
  const out = [];
  if (!stops.length) return controls ? [`the page has ${controls} control(s) but Tab reaches none (WCAG 2.1.1)`] : [];
  if (signedIn && !/skip to/i.test(stops[0].text)) out.push(`the first Tab stop is "${stops[0].text}", not a skip link (WCAG 2.4.1)`);
  for (const s of stops) {
    if (!s.visible) out.push(`focus lands on something with no size: ${s.key} (WCAG 2.4.7)`);
    else if (!s.outline && !s.shadow) out.push(`no visible focus indicator on ${s.key} (WCAG 2.4.7)`);
  }
  return out;
}

/** One block per distinct problem, with the pages and widths it shows on, worst first. */
export function summarize(findings) {
  const rank = { critical: 0, serious: 1, moderate: 2, minor: 3 };
  const groups = new Map();
  for (const f of findings) {
    const k = `${f.id}\u0000${f.help}`;
    const g = groups.get(k) ?? { id: f.id, impact: f.impact, help: f.help, where: new Set(), targets: new Set() };
    g.where.add(`${f.page} (${f.viewport})`);
    for (const n of f.nodes ?? []) g.targets.add(n.target);
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => (rank[a.impact] ?? 9) - (rank[b.impact] ?? 9) || a.id.localeCompare(b.id))
    .map(g => `[${g.impact}] ${g.id}: ${g.help}\n    on: ${[...g.where].join('; ')}${g.targets.size ? `\n    elements: ${[...g.targets].slice(0, 6).join(' | ')}` : ''}`)
    .join('\n');
}
