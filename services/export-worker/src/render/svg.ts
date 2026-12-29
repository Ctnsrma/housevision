import { plainText, type Canvas, type Stroke, type TextStyle } from './canvas.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v: number) => String(Math.round(v * 100) / 100);
const strokeAttrs = (s: Stroke = {}) =>
  `stroke="${s.color ?? '#000'}" stroke-width="${n(s.width ?? 0.25)}"${s.dash ? ` stroke-dasharray="${s.dash.map(n).join(' ')}"` : ''}`;

/** A Canvas that collects SVG elements; sizes in mm. */
export class SvgCanvas implements Canvas {
  readonly parts: string[] = [];
  constructor(private readonly dy = 0) {}
  line(x1: number, y1: number, x2: number, y2: number, s?: Stroke) {
    this.parts.push(`<line x1="${n(x1)}" y1="${n(y1 + this.dy)}" x2="${n(x2)}" y2="${n(y2 + this.dy)}" ${strokeAttrs(s)} fill="none"/>`);
  }
  rect(x: number, y: number, w: number, h: number, s: { stroke?: string; fill?: string; width?: number; dash?: number[] }) {
    this.parts.push(`<rect x="${n(x)}" y="${n(y + this.dy)}" width="${n(w)}" height="${n(h)}" fill="${s.fill ?? 'none'}"` +
      (s.stroke ? ` ${strokeAttrs({ color: s.stroke, width: s.width, dash: s.dash })}` : '') + '/>');
  }
  arc(cx: number, cy: number, r: number, a: number, b: number, s?: Stroke) {
    const p = (deg: number) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + this.dy + r * Math.sin((deg * Math.PI) / 180)];
    const [x1, y1] = p(a), [x2, y2] = p(b);
    this.parts.push(`<path d="M${n(x1)} ${n(y1)} A${n(r)} ${n(r)} 0 ${b - a > 180 ? 1 : 0} 1 ${n(x2)} ${n(y2)}" ${strokeAttrs(s)} fill="none"/>`);
  }
  text(x: number, y: number, str: string, t: TextStyle) {
    const anchor = t.anchor && t.anchor !== 'start' ? ` text-anchor="${t.anchor}"` : '';
    const rot = t.rotate ? ` transform="rotate(${n(t.rotate)} ${n(x)} ${n(y + this.dy)})"` : '';
    this.parts.push(`<text x="${n(x)}" y="${n(y + this.dy)}" font-size="${n(t.size)}"${t.bold ? ' font-weight="bold"' : ''}` +
      `${t.italic ? ' font-style="italic"' : ''}${anchor}${rot} fill="${t.color ?? '#000'}">${esc(plainText(str))}</text>`);
  }
}

export function svgDocument(widthMm: number, heightMm: number, title: string, body: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(widthMm)}mm" height="${n(heightMm)}mm" viewBox="0 0 ${n(widthMm)} ${n(heightMm)}" ` +
    `font-family="Helvetica, Arial, sans-serif">\n<title>${esc(plainText(title))}</title>\n` +
    `<rect width="100%" height="100%" fill="#fff"/>\n${body.join('\n')}\n</svg>\n`;
}
