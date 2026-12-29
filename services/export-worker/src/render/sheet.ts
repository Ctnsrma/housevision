import type { Layout } from '@housevision/design-engine';
import { textWidth, wrap, type Canvas } from './canvas.js';
import { MARGIN_FT, MM_PER_FT, PAGE, type PlanFloor } from './drawing.js';
import { DISCLAIMER, WATERMARK, dateLine, ftIn, versionLine, type Snapshot } from './snapshot.js';

const INK = '#222222';
const LIGHT = '#8a8a8a';

/**
 * One floor drawn on a box of paper (mm), at 1:scale. Plot feet map to paper with the front (road side) at the bottom.
 * Returns the paper position of a plot point, for callers that add to the drawing.
 */
export function drawPlan(c: Canvas, layout: Layout, f: PlanFloor, box: { x: number; y: number; w: number; h: number }, scale: number, opts: { labels?: boolean } = {}) {
  const k = MM_PER_FT / scale; // mm of paper per foot
  const extentW = (layout.plot.width + 2 * MARGIN_FT) * k, extentH = (layout.plot.depth + 2 * MARGIN_FT) * k;
  const ox = box.x + (box.w - extentW) / 2 + MARGIN_FT * k;
  const oy = box.y + (box.h - extentH) / 2 + MARGIN_FT * k + layout.plot.depth * k; // paper y of the plot's front edge
  const X = (x: number) => ox + x * k, Y = (y: number) => oy - y * k;
  // Text sized for paper, not for the plot: readable at 1:50 and 1:200 alike.
  const fs = Math.max(1.6, Math.min(3, k * 0.9));

  // Plot boundary.
  c.rect(X(0), Y(layout.plot.depth), layout.plot.width * k, layout.plot.depth * k, { stroke: LIGHT, width: 0.25, dash: [2, 1.2] });
  // Rooms (light fill), then walls over them.
  for (const r of f.rooms) c.rect(X(r.rect.x), Y(r.rect.y + r.rect.d), r.rect.w * k, r.rect.d * k, { fill: '#f4f2ee' });
  for (const i of f.items) c.rect(X(i.x), Y(i.y + i.d), i.w * k, i.d * k, { stroke: i.layer === 'furniture' ? '#9a8f80' : '#5b7fa6', width: 0.15 });
  for (const w of f.walls) c.rect(X(w.x), Y(w.y + w.d), w.w * k, w.d * k, { fill: w.kind === 'exterior' ? INK : '#555555' });
  for (const win of f.windows) for (const l of win.lines) c.line(X(l.x1), Y(l.y1), X(l.x2), Y(l.y2), { width: 0.2, color: '#2f6db5' });
  for (const d of f.doors) {
    c.line(X(d.leaf.x1), Y(d.leaf.y1), X(d.leaf.x2), Y(d.leaf.y2), { width: 0.3, color: INK });
    // Plan angles run counter-clockwise with y up; on paper (y down) the same arc runs from -end to -start.
    c.arc(X(d.hinge.x), Y(d.hinge.y), d.radius * k, -d.endDeg, -d.startDeg, { width: 0.15, color: LIGHT });
  }
  if (opts.labels ?? true) {
    for (const r of f.rooms) {
      const cx = X(r.cx), cy = Y(r.cy);
      c.text(cx, cy - fs * 0.4, r.name, { size: fs, bold: true, anchor: 'middle', color: INK });
      c.text(cx, cy + fs * 0.8, r.size, { size: fs * 0.8, anchor: 'middle', color: '#444444' });
      c.text(cx, cy + fs * 1.8, `${r.area} sq ft`, { size: fs * 0.75, anchor: 'middle', color: LIGHT });
    }
    for (const n of f.notes) c.text(X(n.x), Y(n.y), n.text.slice(0, 80), { size: fs * 0.75, italic: true, color: '#7a4b00' });
  }

  // Overall dimensions: plot width below, plot depth to the left.
  const tick = 1.2;
  const yDim = Y(0) + 3 * k;
  c.line(X(0), yDim, X(layout.plot.width), yDim, { width: 0.2, color: INK });
  for (const x of [0, layout.plot.width]) c.line(X(x) - tick / 2, yDim + tick / 2, X(x) + tick / 2, yDim - tick / 2, { width: 0.3, color: INK });
  c.text((X(0) + X(layout.plot.width)) / 2, yDim - 0.8, ftIn(layout.plot.width), { size: fs * 0.85, anchor: 'middle', color: INK });
  const xDim = X(0) - 3 * k;
  c.line(xDim, Y(0), xDim, Y(layout.plot.depth), { width: 0.2, color: INK });
  for (const y of [0, layout.plot.depth]) c.line(xDim - tick / 2, Y(y) + tick / 2, xDim + tick / 2, Y(y) - tick / 2, { width: 0.3, color: INK });
  c.text(xDim - 0.8, (Y(0) + Y(layout.plot.depth)) / 2, ftIn(layout.plot.depth), { size: fs * 0.85, anchor: 'middle', color: INK, rotate: -90 });
  c.text((X(0) + X(layout.plot.width)) / 2, yDim + fs * 1.4, 'Front (road side)', { size: fs * 0.7, anchor: 'middle', color: LIGHT });

  // North arrow: north is northDeg clockwise from the plot's rear direction (up on paper).
  const nx = X(layout.plot.width) + 2.5 * k, ny = Y(layout.plot.depth) + 2 * k, len = Math.max(5, 2.2 * k);
  const th = (layout.plot.northDeg * Math.PI) / 180;
  const tip = [nx + len * Math.sin(th), ny - len * Math.cos(th)];
  c.line(nx, ny, tip[0], tip[1], { width: 0.35, color: INK });
  c.line(tip[0], tip[1], tip[0] - 1.2 * Math.sin(th + 0.5), tip[1] + 1.2 * Math.cos(th + 0.5), { width: 0.35, color: INK });
  c.line(tip[0], tip[1], tip[0] - 1.2 * Math.sin(th - 0.5), tip[1] + 1.2 * Math.cos(th - 0.5), { width: 0.35, color: INK });
  c.text(tip[0] + 1.6 * Math.sin(th), tip[1] - 1.6 * Math.cos(th) + 1, 'N', { size: 2.6, bold: true, anchor: 'middle', color: INK });
  return { X, Y, k };
}

/** A whole sheet: border, the floor at scale, title block, disclaimer, and the Free watermark (FR-EXP-15, 24). */
export function drawPlanSheet(c: Canvas, s: Snapshot, f: PlanFloor, paper: { w: number; h: number }, scale: number, paperName: string, sheet: { n: number; of: number }) {
  const m = PAGE.margin;
  if (s.watermark) watermark(c, paper); // first, so the drawing stays readable over it
  c.rect(m, m, paper.w - 2 * m, paper.h - 2 * m, { stroke: INK, width: 0.35 });
  const drawing = { x: m, y: m, w: paper.w - 2 * m, h: paper.h - 2 * m - PAGE.title };
  drawPlan(c, s.version.layout, f, drawing, scale);

  // Title block.
  const ty = paper.h - m - PAGE.title;
  c.line(m, ty, paper.w - m, ty, { width: 0.35, color: INK });
  const col = paper.w - m - 70;
  c.line(col, ty, col, paper.h - m, { width: 0.25, color: INK });
  c.text(m + 3, ty + 6.5, s.project.name, { size: 4.2, bold: true, color: INK });
  c.text(m + 3, ty + 12, `${f.title} plan  -  ${versionLine(s)}`, { size: 3, color: INK });
  wrap(DISCLAIMER, col - m - 6, 2.2).slice(0, 4).forEach((line, i) => c.text(m + 3, ty + 17.5 + i * 3, line, { size: 2.2, color: '#5a5a5a' }));
  c.text(col + 3, ty + 6.5, 'HouseVision', { size: 4, bold: true, color: INK });
  c.text(col + 3, ty + 12, `Scale 1:${scale} on ${paperName}`, { size: 2.8, color: INK });
  c.text(col + 3, ty + 16.5, 'Units: feet and inches', { size: 2.6, color: INK });
  c.text(col + 3, ty + 21, dateLine(s), { size: 2.6, color: INK });
  c.text(col + 3, ty + 25.5, `Sheet ${sheet.n} of ${sheet.of}`, { size: 2.6, color: INK });
  c.text(col + 3, ty + 30, s.version.validation.valid ? 'Passes every hard rule' : 'Has hard-rule failures', { size: 2.4, color: s.version.validation.valid ? '#2b6a2b' : '#a12a2a' });
}

/** FR-EXP-24: across the page, sized to fit it, in a tint light enough to read through. */
export function watermark(c: Canvas, paper: { w: number; h: number }) {
  const size = (0.8 * Math.min(paper.w, paper.h * 1.6)) / textWidth(WATERMARK, 1, true);
  c.text(paper.w / 2, paper.h / 2, WATERMARK, { size, bold: true, anchor: 'middle', color: '#ececec', rotate: -28 });
}
