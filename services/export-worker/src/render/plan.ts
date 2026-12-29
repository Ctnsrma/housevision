import { PAPER, chooseScale, planFloors } from './drawing.js';
import { PdfDoc } from './pdf.js';
import { drawPlanSheet } from './sheet.js';
import { SvgCanvas, svgDocument } from './svg.js';
import { versionLine, type Snapshot } from './snapshot.js';

/** The paper and scale an export is drawn at; the request has already checked that it fits (FR-EXP-13). */
export function sheetSetup(s: Snapshot) {
  const paperName = s.options.paper ?? 'A3';
  const scale = chooseScale(s.version.layout, paperName, s.options.scale);
  if (!scale) throw new Error(`the plan does not fit ${paperName} at any standard scale`);
  return { paperName, paper: PAPER[paperName], scale };
}

/** FR-EXP-13: one landscape sheet per floor, at a standard scale, with dimensions and room names. */
export function planPdf(s: Snapshot): Buffer {
  const { paperName, paper, scale } = sheetSetup(s);
  const doc = new PdfDoc(`${s.project.name} - ${versionLine(s)} - plans`);
  const floors = planFloors(s.version.layout);
  floors.forEach((f, i) => drawPlanSheet(doc.page(paper.w, paper.h), s, f, paper, scale, paperName, { n: i + 1, of: floors.length }));
  return doc.toBuffer(new Date(s.exportedAt));
}

/** The same sheets as one SVG, stacked top to bottom, in real paper millimetres. */
export function planSvg(s: Snapshot): Buffer {
  const { paperName, paper, scale } = sheetSetup(s);
  const floors = planFloors(s.version.layout);
  const body: string[] = [];
  floors.forEach((f, i) => {
    const c = new SvgCanvas(i * paper.h);
    drawPlanSheet(c, s, f, paper, scale, paperName, { n: i + 1, of: floors.length });
    body.push(`<g id="floor-${f.level}">`, ...c.parts, '</g>');
  });
  return Buffer.from(svgDocument(paper.w, paper.h * floors.length, `${s.project.name} - ${versionLine(s)}`, body), 'utf8');
}
