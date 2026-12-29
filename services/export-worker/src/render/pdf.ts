import { deflateSync } from 'node:zlib';
import { plainText, textWidth, type Canvas, type Stroke, type TextStyle } from './canvas.js';

/**
 * A small PDF 1.4 writer: vector lines, rectangles, arcs and text in the standard Helvetica fonts (no embedded fonts,
 * no images). Enough for plans at scale and a text report, with no dependency to install (ADR-033).
 */
const PT_PER_MM = 72 / 25.4;
const num = (v: number) => (Math.round(v * 1000) / 1000).toString();

function rgb(color = '#000'): string {
  const h = color.replace('#', '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
  return `${num(r)} ${num(g)} ${num(b)}`;
}

const pdfString = (s: string) => `(${plainText(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`;

export class PdfPage implements Canvas {
  readonly ops: string[] = [];
  constructor(readonly widthMm: number, readonly heightMm: number) {}
  private X = (x: number) => num(x * PT_PER_MM);
  private Y = (y: number) => num((this.heightMm - y) * PT_PER_MM);
  private stroke(s: Stroke = {}) {
    this.ops.push(`${num((s.width ?? 0.25) * PT_PER_MM)} w ${rgb(s.color)} RG [${(s.dash ?? []).map(d => num(d * PT_PER_MM)).join(' ')}] 0 d`);
  }
  line(x1: number, y1: number, x2: number, y2: number, s?: Stroke) {
    this.stroke(s);
    this.ops.push(`${this.X(x1)} ${this.Y(y1)} m ${this.X(x2)} ${this.Y(y2)} l S`);
  }
  rect(x: number, y: number, w: number, h: number, s: { stroke?: string; fill?: string; width?: number; dash?: number[] }) {
    if (s.stroke) this.stroke({ color: s.stroke, width: s.width, dash: s.dash });
    if (s.fill) this.ops.push(`${rgb(s.fill)} rg`);
    const op = s.fill && s.stroke ? 'B' : s.fill ? 'f' : 'S';
    this.ops.push(`${this.X(x)} ${this.Y(y + h)} ${num(w * PT_PER_MM)} ${num(h * PT_PER_MM)} re ${op}`);
  }
  arc(cx: number, cy: number, r: number, a: number, b: number, s?: Stroke) {
    this.stroke(s);
    // Cubic Bezier pieces of at most 90 degrees, worked out on the page (y down) and then mapped.
    const steps = Math.max(1, Math.ceil((b - a) / 90));
    const d = (b - a) / steps;
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const k = (4 / 3) * Math.tan(rad(d) / 4);
    const pt = (deg: number) => [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))];
    const [sx, sy] = pt(a);
    const path = [`${this.X(sx)} ${this.Y(sy)} m`];
    for (let i = 0; i < steps; i++) {
      const t0 = rad(a + i * d), t1 = rad(a + (i + 1) * d);
      const c1 = [cx + r * (Math.cos(t0) - k * Math.sin(t0)), cy + r * (Math.sin(t0) + k * Math.cos(t0))];
      const c2 = [cx + r * (Math.cos(t1) + k * Math.sin(t1)), cy + r * (Math.sin(t1) - k * Math.cos(t1))];
      const [ex, ey] = pt(a + (i + 1) * d);
      path.push(`${this.X(c1[0])} ${this.Y(c1[1])} ${this.X(c2[0])} ${this.Y(c2[1])} ${this.X(ex)} ${this.Y(ey)} c`);
    }
    this.ops.push(`${path.join(' ')} S`);
  }
  text(x: number, y: number, str: string, t: TextStyle) {
    const font = t.bold ? '/F2' : t.italic ? '/F3' : '/F1';
    const w = textWidth(str, t.size, t.bold);
    const shift = t.anchor === 'middle' ? -w / 2 : t.anchor === 'end' ? -w : 0;
    // Rotation is clockwise on the page (y down), so counter-clockwise in PDF space by the negated angle.
    const th = (-(t.rotate ?? 0) * Math.PI) / 180;
    const [c, s] = [Math.cos(th), Math.sin(th)];
    const ox = x * PT_PER_MM + shift * PT_PER_MM * c, oy = (this.heightMm - y) * PT_PER_MM + shift * PT_PER_MM * s;
    this.ops.push(`BT ${font} ${num(t.size * PT_PER_MM)} Tf ${rgb(t.color)} rg ${num(c)} ${num(s)} ${num(-s)} ${num(c)} ${num(ox)} ${num(oy)} Tm ${pdfString(str)} Tj ET`);
  }
}

export class PdfDoc {
  readonly pages: PdfPage[] = [];
  constructor(private readonly title: string) {}
  page(widthMm: number, heightMm: number): PdfPage {
    const p = new PdfPage(widthMm, heightMm);
    this.pages.push(p);
    return p;
  }
  toBuffer(createdAt = new Date()): Buffer {
    const objects: Buffer[] = [];
    const add = (body: Buffer | string) => { objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body); return objects.length; };
    const catalog = add(''), pagesId = add('');
    const fonts = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique']
      .map(f => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
    const kids: number[] = [];
    for (const p of this.pages) {
      const content = deflateSync(Buffer.from(p.ops.join('\n'), 'latin1'));
      const stream = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(p.widthMm * PT_PER_MM)} ${num(p.heightMm * PT_PER_MM)}] ` +
        `/Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >> >> /Contents ${stream} 0 R >>`));
    }
    objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'latin1');
    objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');
    const d = createdAt.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const info = add(`<< /Title ${pdfString(this.title)} /Producer (HouseVision export-worker) /CreationDate (D:${d}Z) >>`);

    const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
    let offset = chunks[0].length;
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
      offsets.push(offset);
      chunks.push(obj);
      offset += obj.length;
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'));
    return Buffer.concat(chunks);
  }
}
