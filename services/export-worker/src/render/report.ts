import { metrics, roomLabel } from '@housevision/design-engine';
import { wrap } from './canvas.js';
import { MARGIN_FT, MM_PER_FT, floorTitle, planFloors } from './drawing.js';
import { PdfDoc, type PdfPage } from './pdf.js';
import { drawPlan, watermark } from './sheet.js';
import { DISCLAIMER, dateLine, ftIn, rupees, versionLine, type Range, type Snapshot } from './snapshot.js';

const A4 = { w: 210, h: 297 };
const M = 16; // margin, mm
const INK = '#222222', MUTED = '#5a5a5a';

/** Text flowing down A4 pages, with a new page when the next block does not fit. */
class Flow {
  page!: PdfPage;
  y = 0;
  constructor(private readonly doc: PdfDoc, private readonly marked: boolean) { this.newPage(); }
  newPage() {
    this.page = this.doc.page(A4.w, A4.h);
    if (this.marked) watermark(this.page, A4); // under everything else on the page
    this.y = M + 6;
  }
  ensure(h: number) { if (this.y + h > A4.h - M - 12) this.newPage(); }
  heading(t: string) {
    this.ensure(16);
    this.y += 4;
    this.page.text(M, this.y, t, { size: 5, bold: true, color: INK });
    this.y += 2;
    this.page.line(M, this.y, A4.w - M, this.y, { width: 0.3, color: '#999999' });
    this.y += 5;
  }
  para(t: string, size = 3.4, color = INK, italic = false) {
    for (const line of wrap(t, A4.w - 2 * M, size)) { this.ensure(size * 1.5); this.page.text(M, this.y, line, { size, color, italic }); this.y += size * 1.45; }
    this.y += 1;
  }
  kv(rows: [string, string][]) {
    for (const [k, v] of rows) {
      const lines = wrap(v, A4.w - 2 * M - 58, 3.3);
      this.ensure(lines.length * 4.8);
      this.page.text(M, this.y, k, { size: 3.3, color: MUTED });
      lines.forEach((l, i) => this.page.text(M + 58, this.y + i * 4.8, l, { size: 3.3, color: INK }));
      this.y += lines.length * 4.8;
    }
    this.y += 2;
  }
  table(headers: string[], widths: number[], rows: string[][], align: ('start' | 'end')[] = []) {
    const row = (cells: string[], bold: boolean) => {
      this.ensure(5);
      let x = M;
      cells.forEach((c, i) => {
        const right = align[i] === 'end';
        this.page.text(right ? x + widths[i] - 1 : x, this.y, c, { size: 3.1, bold, color: bold ? INK : '#333333', anchor: right ? 'end' : 'start' });
        x += widths[i];
      });
      this.y += 4.6;
    };
    row(headers, true);
    this.page.line(M, this.y - 3.4, M + widths.reduce((a, b) => a + b, 0), this.y - 3.4, { width: 0.2, color: '#aaaaaa' });
    for (const r of rows) row(r, false);
    this.y += 2;
  }
}

const pct = (n: number) => `${Math.round(n * 100)}/100`;
const range = (r: Range) => `${rupees(r.low)} - ${rupees(r.high)} (likely ${rupees(r.likely)})`;
const words = (s: string) => s.replace(/_/g, ' ');

function requirementRows(doc: Record<string, unknown>): [string, string][] {
  const d = doc as {
    unit?: string; plot?: { width: number; depth: number }; builtUpArea?: number; floors?: number; budgetPaise?: number;
    budgetIncludesInteriors?: boolean; constructionType?: string; style?: string; priorities?: string[]; vastu?: boolean; notes?: string;
    rooms?: { bedrooms?: number; bathrooms?: number; kitchens?: number; attachedBathrooms?: number; livingDining?: string; parkingSlots?: number; extras?: string[] };
  };
  const u = d.unit === 'm' ? 'm' : 'ft';
  const rows: [string, string][] = [];
  if (d.plot) rows.push(['Plot', `${d.plot.width} x ${d.plot.depth} ${u}`]);
  if (d.builtUpArea !== undefined) rows.push(['Built-up area wanted', `${d.builtUpArea} sq ${u}`]);
  if (d.floors !== undefined) rows.push(['Floors', String(d.floors)]);
  if (d.rooms) {
    const r = d.rooms;
    rows.push(['Rooms', `${r.bedrooms ?? 0} bedrooms, ${r.bathrooms ?? 0} bathrooms (${r.attachedBathrooms ?? 0} attached), ${r.kitchens ?? 0} kitchen(s)`]);
    rows.push(['Living and dining', words(r.livingDining ?? '-')]);
    rows.push(['Parking', `${r.parkingSlots ?? 0} slot(s)`]);
    if (r.extras?.length) rows.push(['Extra rooms', r.extras.map(words).join(', ')]);
  }
  if (d.style) rows.push(['Style', words(d.style)]);
  if (d.constructionType) rows.push(['Construction', words(d.constructionType)]);
  if (d.priorities) rows.push(['Priorities, in order', d.priorities.map(words).join(', ')]);
  if (d.vastu !== undefined) rows.push(['Vastu', d.vastu ? 'Followed where possible' : 'Not asked for']);
  if (d.budgetPaise !== undefined) rows.push(['Budget', `${rupees(d.budgetPaise)}${d.budgetIncludesInteriors ? ', interiors included' : ', interiors not included'}`]);
  if (d.notes) rows.push(['Notes', d.notes]);
  return rows;
}

/** Site profile values, one level deep; anything nested further is summarised. */
function siteRows(site: Record<string, unknown>): [string, string][] {
  const skip = new Set(['projectId', 'updatedBy', 'updatedAt', 'advisory']);
  const show = (v: unknown): string => {
    if (v === null || v === undefined) return '-';
    if (Array.isArray(v)) return v.map(show).join(', ') || '-';
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if ('value' in o) return `${show(o.value)}${o.assumed ? ' (assumed)' : ''}`;
      return Object.entries(o).map(([k, x]) => `${words(k)}: ${show(x)}`).join('; ');
    }
    return words(String(v));
  };
  return Object.entries(site).filter(([k]) => !skip.has(k)).map(([k, v]) => [words(k.replace(/([A-Z])/g, ' $1').toLowerCase()).replace(/^\w/, c => c.toUpperCase()), show(v)]);
}

/** FR-EXP-14: requirements, design, scores, site analysis and cost estimate, with the version, date and disclaimer. */
export function reportPdf(s: Snapshot): Buffer {
  const doc = new PdfDoc(`${s.project.name} - ${versionLine(s)} - report`);
  const f = new Flow(doc, s.watermark);
  const layout = s.version.layout;

  f.page.text(M, f.y + 4, s.project.name, { size: 8, bold: true, color: INK });
  f.y += 12;
  f.para(`Project report  -  ${versionLine(s)}  -  ${dateLine(s)}`, 3.4, MUTED);
  f.para(`Region ${s.project.region}`, 3.4, MUTED);
  f.page.rect(M, f.y, A4.w - 2 * M, 17, { fill: '#fff6e0', stroke: '#e0b860', width: 0.3 });
  wrap(DISCLAIMER, A4.w - 2 * M - 6, 3).slice(0, 4).forEach((l, i) => f.page.text(M + 3, f.y + 5 + i * 3.8, l, { size: 3, color: '#6a4a00' }));
  f.y += 22;

  f.heading('Requirements');
  if (s.requirement) f.kv(requirementRows((s.requirement.document ?? s.requirement) as Record<string, unknown>));
  else f.para('No requirement version is linked to this design.', 3.4, MUTED, true);

  f.heading('Design');
  const floors = [...layout.floors].sort((a, b) => a.level - b.level);
  const total = floors.reduce((n, fl) => n + fl.rooms.reduce((m, r) => m + r.w * r.d, 0), 0);
  f.kv([
    ['Plot', `${ftIn(layout.plot.width)} x ${ftIn(layout.plot.depth)}`],
    ['Floors', String(floors.length)],
    ['Total room area', `${Math.round(total)} sq ft`],
    ['Hard rules', s.version.validation.valid ? 'All pass' : `${s.version.validation.violations.filter(v => v.severity === 'hard').length} failing`],
  ]);
  for (const fl of floors) {
    f.ensure(14);
    f.para(floorTitle(fl.level), 3.6, INK);
    f.table(['Room', 'Size', 'Area'], [80, 50, 30], fl.rooms.map(r => [roomLabel(r), `${ftIn(r.w)} x ${ftIn(r.d)}`, `${Math.round(r.w * r.d)} sq ft`]), ['start', 'start', 'end']);
  }
  const issues = s.version.validation.violations;
  if (issues.length) {
    f.para('Rule checks', 3.6, INK);
    for (const v of issues.slice(0, 20)) f.para(`${v.severity === 'hard' ? 'Hard' : 'Advice'}: ${v.message}`, 3.1, v.severity === 'hard' ? '#a12a2a' : MUTED);
    if (issues.length > 20) f.para(`and ${issues.length - 20} more.`, 3.1, MUTED, true);
  }

  f.heading('Scores (indicative)');
  const m = metrics(layout);
  f.kv([
    ['Compactness', pct(m.compactness.score)],
    ['Circulation', `${pct(m.circulation.score)} (corridor share ${Math.round(m.circulation.ratio * 100)}%)`],
    ['Room adjacency', pct(m.adjacency.score)],
    ['Daylight', `summer ${pct(m.daylight.summer)}, winter ${pct(m.daylight.winter)}`],
  ]);
  f.para('Scores come from the design engine with simplified models, for comparing options, not for certification.', 3, MUTED, true);

  f.heading('Site analysis (advisory)');
  if (s.site) {
    f.kv(siteRows(s.site));
    if (typeof s.site.advisory === 'string') f.para(s.site.advisory, 3, MUTED, true);
  } else f.para('No site profile has been entered for this project.', 3.4, MUTED, true);

  f.heading('Cost estimate');
  const e = s.estimate;
  if (e) {
    f.kv([
      ['Total', range(e.total)],
      ['Price date', `${e.priceDate}${e.stale ? ' (older than 90 days: prices may have moved)' : ''}`],
      ['Price catalogue', `${e.catalogVersion}${e.result.placeholderPrices ? ' (PLACEHOLDER prices)' : ''}`],
      ['Contingency', `${e.contingencyPct}% (${rupees(e.result.contingency.likely)} likely)`],
    ]);
    f.table(['Stage', 'Low', 'Likely', 'High'], [58, 38, 38, 38],
      e.result.byStage.map(b => [words(b.stage), rupees(b.amount.low), rupees(b.amount.likely), rupees(b.amount.high)]), ['start', 'end', 'end', 'end']);
    f.para('Before tax and contingency by stage. Estimates are ranges, not quotes.', 3, MUTED, true);
  } else f.para('No estimate has been saved for this design version.', 3.4, MUTED, true);

  // Plans, one floor per half page, not to scale.
  f.heading('Plans (not to scale)');
  for (const pf of planFloors(layout)) {
    const h = 110;
    f.ensure(h + 8);
    f.para(pf.title, 3.6, INK);
    const box = { x: M, y: f.y, w: A4.w - 2 * M, h };
    const need = Math.max(((layout.plot.width + 2 * MARGIN_FT) * MM_PER_FT) / box.w, ((layout.plot.depth + 2 * MARGIN_FT) * MM_PER_FT) / box.h);
    drawPlan(f.page, layout, pf, box, need);
    f.y += h + 4;
  }

  // Header and footer on every page, now that the count is known.
  doc.pages.forEach((p, i) => {
    p.text(M, A4.h - M + 2, `${s.project.name}  -  ${versionLine(s)}  -  ${dateLine(s)}`, { size: 2.6, color: MUTED });
    p.text(A4.w - M, A4.h - M + 2, `Page ${i + 1} of ${doc.pages.length}`, { size: 2.6, color: MUTED, anchor: 'end' });
    p.text(M, A4.h - M + 6, 'Preliminary design - not for construction. Structural, soil and foundation information is advisory.', { size: 2.4, color: MUTED });
  });
  return doc.toBuffer(new Date(s.exportedAt));
}
