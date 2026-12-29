import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import { render, chooseScale, rupees, ftIn, DISCLAIMER, type Format } from '../src/render/index.js';
import { planFloor, fitsAt } from '../src/render/drawing.js';
import { crc32, zipStored } from '../src/render/xlsx.js';
import { textWidth, wrap, plainText } from '../src/render/canvas.js';
import { layout, snapshot } from './fixtures.js';

/** The objects of a PDF from its xref table, checking every offset points at "n 0 obj". */
function pdfObjects(buf: Buffer): string[] {
  const s = buf.toString('latin1');
  expect(s.startsWith('%PDF-1.4')).toBe(true);
  expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
  const start = Number(/startxref\n(\d+)/.exec(s)![1]);
  expect(s.slice(start, start + 4)).toBe('xref');
  const count = Number(/xref\n0 (\d+)/.exec(s.slice(start))![1]);
  const entries = s.slice(start).split('\n').slice(2, 2 + count);
  return entries.slice(1).map((e, i) => {
    const off = Number(e.slice(0, 10));
    expect(s.slice(off, off + String(i + 1).length + 6)).toBe(`${i + 1} 0 obj`);
    return s.slice(off, s.indexOf('endobj', off));
  });
}
/** All text shown on PDF pages (content streams inflated). */
function pdfText(buf: Buffer): string {
  const s = buf.toString('latin1');
  const out: string[] = [];
  const re = /(?<!end)stream\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const head = s.lastIndexOf('<<', m.index);
    const len = Number(/\/Length (\d+)/.exec(s.slice(head, m.index))![1]);
    const body = inflateSync(buf.subarray(m.index + 7, m.index + 7 + len)).toString('latin1');
    out.push(...[...body.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map(x => x[1].replace(/\\(.)/g, '$1')));
  }
  return out.join('\n');
}
/** Files in a stored zip, checking each CRC. */
function unzip(buf: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const crc = buf.readUInt32LE(p + 14), size = buf.readUInt32LE(p + 18), nameLen = buf.readUInt16LE(p + 26);
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8');
    const data = buf.subarray(p + 30 + nameLen, p + 30 + nameLen + size);
    expect(crc32(data), name).toBe(crc);
    files.set(name, data.toString('utf8'));
    p += 30 + nameLen + size;
  }
  expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
  return files;
}

describe('helpers', () => {
  it('writes feet and inches, and rupees in Indian grouping', () => {
    expect(ftIn(12.5)).toBe('12\'6"');
    expect(ftIn(10)).toBe('10\'0"');
    expect(ftIn(9.99)).toBe('10\'0"');
    expect(rupees(24_00_000_00)).toBe('Rs 24,00,000');
    expect(rupees(1_23_45_678_00)).toBe('Rs 1,23,45,678');
    expect(rupees(99_00)).toBe('Rs 99');
  });
  it('measures, wraps and cleans text for the built-in fonts', () => {
    expect(textWidth('iiii', 10)).toBeLessThan(textWidth('MMMM', 10));
    const lines = wrap(DISCLAIMER, 80, 3);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(textWidth(l, 3)).toBeLessThanOrEqual(80 + textWidth('Have', 3));
    expect(plainText('12′ × 10″ – ₹5 कमरा')).toBe('12\' x 10" - Rs 5 ????');
  });
  it('chooses the largest standard scale that fits, and refuses one that does not', () => {
    expect(fitsAt(layout, 100, 'A3')).toBe(true);
    expect(chooseScale(layout, 'A3')).toBe(100);
    expect(chooseScale(layout, 'A4')).toBe(100);
    expect(chooseScale({ ...layout, plot: { ...layout.plot, width: 20, depth: 25 } }, 'A3')).toBe(50);
    expect(chooseScale(layout, 'A4', 50)).toBeNull();
    const big = { ...layout, plot: { ...layout.plot, width: 300, depth: 400 } };
    expect(chooseScale(big, 'A4')).toBeNull();
  });
});

describe('plan geometry', () => {
  const f = planFloor(layout.floors[0]);
  it('leaves gaps in the walls for doors and windows', () => {
    // The front wall of the hall (y = 5) is cut by the 3 ft door at x 9..12.
    const front = f.walls.filter(w => Math.abs(w.y + w.d / 2 - 5) < 1e-6 && w.d < 1);
    expect(front.some(w => w.x + w.w <= 9 + 1e-6)).toBe(true);
    expect(front.some(w => w.x >= 12 - 1e-6)).toBe(true);
    expect(front.every(w => w.x + w.w <= 9 + 1e-6 || w.x >= 12 - 1e-6)).toBe(true);
  });
  it('swings doors into their room', () => {
    const d1 = f.doors.find(d => d.id === 'd1')!; // front wall of the hall: opens towards the rear
    expect(d1.leaf).toEqual({ x1: 9, y1: 5, x2: 9, y2: 8 });
    expect([d1.startDeg, d1.endDeg]).toEqual([0, 90]);
    const d2 = f.doors.find(d => d.id === 'd2')!; // right wall of the hall: opens to the left
    expect(d2.leaf.x2).toBeLessThan(d2.leaf.x1);
    expect(f.windows).toHaveLength(2);
    expect(f.rooms.find(r => r.id === 'hall')).toMatchObject({ name: 'Living', size: '12\'0" x 16\'0"', area: 192 });
    expect(f.items[0]).toMatchObject({ layer: 'furniture', label: 'Three-seat sofa', w: 7, d: 3 });
  });
});

describe('files', () => {
  it('pdf_plan: one sheet per floor with names, dimensions, scale, version, date and disclaimer (FR-EXP-13, 15)', () => {
    const out = render('pdf_plan', snapshot({ options: { paper: 'A4' } }));
    expect(out.contentType).toBe('application/pdf');
    expect(out.fileName).toBe('Sharma-House-Ludhiana-v3-plans.pdf');
    const objs = pdfObjects(out.data);
    expect(objs.filter(o => o.includes('/Type /Page ')).length).toBe(2);
    const text = pdfText(out.data);
    for (const t of ['Sharma House (Ludhiana)', 'Ground floor plan', 'First floor plan', 'Living', '12\'0" x 16\'0"', 'Kitchen & store', '30\'0"', '40\'0"',
      'Scale 1:100 on A4', 'Design version 3 (After site visit)', 'Exported 2026-12-28 10:30 UTC', 'Preliminary design', 'Sheet 2 of 2', 'N'])
      expect(text, t).toContain(t);
    expect(text).not.toContain('HouseVision Free');
  });
  it('watermarks PDF and SVG on the Free plan (FR-EXP-24)', () => {
    expect(pdfText(render('pdf_plan', snapshot({ watermark: true })).data)).toContain('HouseVision Free - preliminary');
    expect(render('svg_plan', snapshot({ watermark: true })).data.toString()).toContain('HouseVision Free - preliminary');
  });
  it('svg_plan: real paper size, both floors, text escaped', () => {
    const svg = render('svg_plan', snapshot()).data.toString();
    expect(svg).toMatch(/^<\?xml/);
    expect(svg).toContain('width="420mm" height="594mm"');
    expect(svg).toContain('<g id="floor-1">');
    expect(svg).toContain('Kitchen &amp; store');
    expect(svg).toContain('Scale 1:100 on A3');
    expect(svg).toContain('Preliminary design');
  });
  it('pdf_report: requirements, design, scores, site (advisory) and estimate on numbered pages (FR-EXP-14)', () => {
    const out = render('pdf_report', snapshot());
    const objs = pdfObjects(out.data);
    const pages = objs.filter(o => o.includes('/Type /Page ')).length;
    expect(pages).toBeGreaterThan(1);
    const text = pdfText(out.data);
    for (const t of ['Requirements', 'Rs 40,00,000, interiors not included', 'Design', 'Kitchen & store', 'Scores (indicative)', 'Compactness',
      'Site analysis (advisory)', 'clayey (assumed)', 'Cost estimate', 'Rs 20,00,000 - Rs 29,00,000 (likely Rs 24,00,000)', 'PLACEHOLDER prices',
      'Plans (not to scale)', `Page ${pages} of ${pages}`, 'Preliminary design'])
      expect(text, t).toContain(t);
  });
  it('pdf_report without requirement, site or estimate says so', () => {
    const text = pdfText(render('pdf_report', snapshot({ requirement: null, site: null, estimate: null })).data);
    expect(text).toContain('No requirement version is linked to this design.');
    expect(text).toContain('No site profile has been entered for this project.');
    expect(text).toContain('No estimate has been saved for this design version.');
  });
  it('xlsx: a valid zip with the lines and totals in rupees (FR-EXP-16)', () => {
    const files = unzip(render('xlsx', snapshot()).data);
    expect([...files.keys()]).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheet).toContain('Bricks &lt;red&gt;');
    expect(sheet).toContain('<v>2400000</v>'); // likely total, rupees
    expect(sheet).toContain('<v>220.4</v>');
    expect(sheet).toContain('PLACEHOLDER prices');
    expect(sheet).toContain('Preliminary design');
    expect(() => render('xlsx', snapshot({ estimate: null }))).toThrow(/no estimate/);
  });
  it('zips are readable by the format: stored entries, matching central directory', () => {
    const z = zipStored([{ name: 'a.txt', data: Buffer.from('hello') }]);
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(1);
    expect(crc32(Buffer.from('hello'))).toBe(0x3610a686);
  });
  it('dxf: sections, layers and entities in feet (FR-EXP-17)', () => {
    const dxf = render('dxf', snapshot()).data.toString('latin1');
    const pairs = dxf.split('\r\n');
    expect(pairs.length % 2).toBe(1); // code/value pairs and a final empty string
    expect(dxf).toContain('$INSUNITS\r\n70\r\n2');
    for (const l of ['WALLS-EXTERIOR', 'WALLS-INTERIOR', 'DOORS', 'WINDOWS', 'ROOMS', 'FURNITURE', 'ANNOTATIONS']) expect(dxf).toContain(`LAYER\r\n2\r\n${l}`);
    expect(dxf).toContain('0\r\nARC\r\n8\r\nDOORS');
    expect(dxf).toContain('Kitchen & store');
    expect(dxf).toContain('Units: feet');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
  });
  it('gltf: the viewer model in metres, with consistent accessors (FR-EXP-18)', () => {
    const g = JSON.parse(render('gltf', snapshot()).data.toString());
    expect(g.asset.version).toBe('2.0');
    expect(g.asset.extras).toMatchObject({ version: 'Design version 3 (After site visit)', units: 'metres', disclaimer: DISCLAIMER });
    expect(g.nodes.map((n: { name: string }) => n.name)).toEqual(['Ground floor', 'Floor 1']);
    const buf = Buffer.from(g.buffers[0].uri.split(',')[1], 'base64');
    expect(buf.length).toBe(g.buffers[0].byteLength);
    for (const v of g.bufferViews) expect(v.byteOffset + v.byteLength).toBeLessThanOrEqual(buf.length);
    // The plot is 30 ft wide: nothing beyond 9.15 m in x.
    const xs = g.accessors.filter((a: { max?: number[] }) => a.max).map((a: { max: number[] }) => a.max[0]);
    expect(Math.max(...xs)).toBeLessThanOrEqual(30 * 0.3048 + 0.2);
    for (const m of g.meshes) for (const p of m.primitives) {
      const idx = g.accessors[p.indices];
      expect(idx.count % 36).toBe(0);
      expect(g.accessors[p.attributes.POSITION].count).toBe((idx.count / 36) * 24);
    }
  });
  it('json: the complete design with its version and the disclaimer (FR-EXP-19)', () => {
    const j = JSON.parse(render('json', snapshot()).data.toString());
    expect(j).toMatchObject({ format: 'housevision.design', units: 'feet', disclaimer: DISCLAIMER, version: { number: 3 } });
    expect(j.layout).toEqual(layout);
    expect(j.metrics.totalArea).toBeGreaterThan(0);
  });
  it.each(['pdf_plan', 'svg_plan', 'pdf_report', 'xlsx', 'dxf', 'gltf', 'json'] as Format[])('%s renders a non-empty file', f => {
    expect(render(f, snapshot()).data.length).toBeGreaterThan(200);
  });
});
