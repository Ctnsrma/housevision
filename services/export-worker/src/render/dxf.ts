import { plainText, wrap } from './canvas.js';
import { planFloors } from './drawing.js';
import { DISCLAIMER, dateLine, versionLine, type Snapshot } from './snapshot.js';

/**
 * FR-EXP-17: plans as ASCII DXF (R12 entities), in real-world feet, y towards the rear. Floors sit side by side.
 * Layers follow the editor's layers (FR-EDT-29), so a CAD user can turn them on and off as in the editor.
 */
export const DXF_LAYERS = [
  { name: 'PLOT', color: 8 }, { name: 'WALLS-EXTERIOR', color: 7 }, { name: 'WALLS-INTERIOR', color: 7 },
  { name: 'DOORS', color: 3 }, { name: 'WINDOWS', color: 5 }, { name: 'ROOMS', color: 2 }, { name: 'FURNITURE', color: 30 },
  { name: 'ELECTRICAL', color: 1 }, { name: 'PLUMBING', color: 4 }, { name: 'ANNOTATIONS', color: 6 }, { name: 'TITLE', color: 7 },
] as const;
type LayerName = (typeof DXF_LAYERS)[number]['name'];

const n = (v: number) => (Math.round(v * 10000) / 10000).toString();

export function planDxf(s: Snapshot): Buffer {
  const out: string[] = [];
  const g = (code: number, value: string | number) => out.push(String(code), typeof value === 'number' ? n(value) : value);
  const line = (layer: LayerName, x1: number, y1: number, x2: number, y2: number) => {
    g(0, 'LINE'); g(8, layer); g(10, x1); g(20, y1); g(30, 0); g(11, x2); g(21, y2); g(31, 0);
  };
  const rect = (layer: LayerName, x: number, y: number, w: number, d: number) => {
    line(layer, x, y, x + w, y); line(layer, x + w, y, x + w, y + d); line(layer, x + w, y + d, x, y + d); line(layer, x, y + d, x, y);
  };
  const text = (layer: LayerName, x: number, y: number, h: number, str: string, centre = false) => {
    g(0, 'TEXT'); g(8, layer); g(10, x); g(20, y); g(30, 0); g(40, h); g(1, plainText(str).replace(/[\r\n]+/g, ' '));
    if (centre) { g(72, 1); g(11, x); g(21, y); g(31, 0); }
  };

  // Header: AutoCAD R12, with units declared as feet for readers that look ($INSUNITS 2).
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSUNITS'); g(70, 2);
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, DXF_LAYERS.length);
  for (const l of DXF_LAYERS) { g(0, 'LAYER'); g(2, l.name); g(70, 0); g(62, l.color); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'ENTITIES');
  const { plot } = s.version.layout;
  const gap = 15;
  planFloors(s.version.layout).forEach((f, i) => {
    const ox = i * (plot.width + gap);
    const X = (x: number) => ox + x;
    rect('PLOT', X(0), 0, plot.width, plot.depth);
    text('TITLE', X(0), plot.depth + 3, 1.2, `${f.title} plan`);
    for (const w of f.walls) rect(w.kind === 'exterior' ? 'WALLS-EXTERIOR' : 'WALLS-INTERIOR', X(w.x), w.y, w.w, w.d);
    for (const d of f.doors) {
      line('DOORS', X(d.leaf.x1), d.leaf.y1, X(d.leaf.x2), d.leaf.y2);
      g(0, 'ARC'); g(8, 'DOORS'); g(10, X(d.hinge.x)); g(20, d.hinge.y); g(30, 0); g(40, d.radius); g(50, d.startDeg); g(51, d.endDeg);
    }
    for (const w of f.windows) for (const l of w.lines) line('WINDOWS', X(l.x1), l.y1, X(l.x2), l.y2);
    for (const r of f.rooms) {
      text('ROOMS', X(r.cx), r.cy + 0.4, 0.9, r.name, true);
      text('ROOMS', X(r.cx), r.cy - 0.9, 0.6, `${r.size}  ${r.area} sq ft`, true);
    }
    for (const it of f.items) {
      const layer: LayerName = it.layer === 'electrical' ? 'ELECTRICAL' : it.layer === 'plumbing' ? 'PLUMBING' : 'FURNITURE';
      rect(layer, X(it.x), it.y, it.w, it.d);
    }
    for (const note of f.notes) text('ANNOTATIONS', X(note.x), note.y, 0.6, note.text.slice(0, 200));
  });
  // Title and disclaimer under the floors (FR-EXP-15).
  const lines = [s.project.name, `${versionLine(s)}. ${dateLine(s)}. Units: feet.`, ...wrap(DISCLAIMER, 160, 1)];
  lines.forEach((l, i) => text('TITLE', 0, -4 - i * 1.6, i === 0 ? 1.4 : 0.8, l));
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return Buffer.from(`${out.join('\r\n')}\r\n`, 'latin1');
}
