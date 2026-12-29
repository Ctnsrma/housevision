/**
 * What the plan sheet and the report draw on. Millimetres on paper, origin at the top left, y down; angles in degrees
 * clockwise from +x (as in SVG). The SVG and PDF writers implement it, so a sheet is drawn once for both.
 */
export interface Stroke { width?: number; color?: string; dash?: number[] }
export interface TextStyle { size: number; bold?: boolean; italic?: boolean; anchor?: 'start' | 'middle' | 'end'; color?: string; rotate?: number }
export interface Canvas {
  line(x1: number, y1: number, x2: number, y2: number, s?: Stroke): void;
  rect(x: number, y: number, w: number, h: number, s: { stroke?: string; fill?: string; width?: number; dash?: number[] }): void;
  /** An arc of a circle from angle a to b (b > a). */
  arc(cx: number, cy: number, r: number, a: number, b: number, s?: Stroke): void;
  /** One line of text; (x, y) is on its baseline. */
  text(x: number, y: number, str: string, t: TextStyle): void;
}

// Helvetica advance widths (per 1000 em) for ASCII 32..126, from the standard AFM; used to centre and wrap text.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** The width of one line of text in mm, at `size` mm. */
export function textWidth(str: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of str) { const c = ch.charCodeAt(0); units += c >= 32 && c <= 126 ? HELVETICA[c - 32] : 556; }
  return (units / 1000) * size * (bold ? 1.07 : 1);
}

/** Words into lines no wider than `width` mm. */
export function wrap(str: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of str.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && textWidth(next, size, bold) > width) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out;
}

/** Text drawn by the writers is plain ASCII plus Latin-1, which the PDF's built-in fonts can show. */
export function plainText(s: string): string {
  return s
    .replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201C\u201D\u2033]/g, '"').replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u00D7/g, 'x').replace(/\u20B9/g, 'Rs ').replace(/\u2026/g, '...').replace(/\u00B7/g, '-')
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');
}
