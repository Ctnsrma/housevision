import { metrics } from '@housevision/design-engine';
import { planDxf } from './dxf.js';
import { modelGltf } from './gltf.js';
import { planPdf, planSvg } from './plan.js';
import { reportPdf } from './report.js';
import { DISCLAIMER, dateLine, fileStem, versionLine, type Format, type Snapshot } from './snapshot.js';
import { estimateXlsx } from './xlsx.js';

export interface Rendered { data: Buffer; fileName: string; contentType: string }

/** FR-EXP-19: the complete design data; the layout follows packages/contracts/schemas/layout.v1.json. */
function designJson(s: Snapshot): Buffer {
  return Buffer.from(JSON.stringify({
    format: 'housevision.design', formatVersion: 1,
    project: { name: s.project.name, region: s.project.region },
    version: { id: s.version.id, number: s.version.number, label: s.version.label, createdAt: s.version.createdAt, approvedAt: s.version.approvedAt },
    exportedAt: s.exportedAt, summary: `${versionLine(s)}. ${dateLine(s)}.`, units: 'feet', disclaimer: DISCLAIMER,
    layout: s.version.layout, validation: s.version.validation, metrics: metrics(s.version.layout),
  }, null, 2), 'utf8');
}

const KINDS: Record<Format, { ext: string; type: string; suffix: string; make: (s: Snapshot) => Buffer }> = {
  pdf_plan: { ext: 'pdf', type: 'application/pdf', suffix: 'plans', make: planPdf },
  svg_plan: { ext: 'svg', type: 'image/svg+xml', suffix: 'plans', make: planSvg },
  pdf_report: { ext: 'pdf', type: 'application/pdf', suffix: 'report', make: reportPdf },
  xlsx: { ext: 'xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', suffix: 'estimate', make: estimateXlsx },
  dxf: { ext: 'dxf', type: 'image/vnd.dxf', suffix: 'plans', make: planDxf },
  gltf: { ext: 'gltf', type: 'model/gltf+json', suffix: 'model', make: modelGltf },
  json: { ext: 'json', type: 'application/json', suffix: 'design', make: designJson },
};

export function render(format: Format, s: Snapshot): Rendered {
  const k = KINDS[format];
  return { data: k.make(s), fileName: `${fileStem(s)}-${k.suffix}.${k.ext}`, contentType: k.type };
}

export * from './snapshot.js';
export { chooseScale, PAPER, SCALES } from './drawing.js';
