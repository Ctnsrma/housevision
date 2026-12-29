import type { Layout, ValidationResult } from '@housevision/design-engine';

/**
 * Everything a file is made from, gathered when the export is asked for with the caller's own token (ADR-033), so the
 * worker never needs credentials of its own and never reads another service's database.
 */
export interface Snapshot {
  project: { id: string; name: string; region: string };
  design: { id: string; reqVersionId: string | null };
  version: {
    id: string; number: number; label: string | null; createdAt: string; approvedAt: string | null;
    layout: Layout; validation: ValidationResult;
  };
  /** pdf_report only; null when the project has none. */
  requirement?: Record<string, unknown> | null;
  /** pdf_report only (site-svc site profile, ADVISORY). */
  site?: Record<string, unknown> | null;
  /** pdf_report and xlsx: the latest estimate saved for this version (estimation-svc Estimate). */
  estimate?: EstimateData | null;
  exportedAt: string;
  watermark: boolean;
  options: { scale?: number; paper?: 'A4' | 'A3' };
}

export interface Range { low: number; likely: number; high: number }
export interface EstimateData {
  id: string; priceDate: string; catalogVersion: string; stale: boolean; contingencyPct: number; total: Range;
  result: {
    placeholderPrices?: boolean; builtUpAreaSqft?: number;
    lines: { stage: string; item: string; name: string; quantity: number; unit: string; basis: string; wastagePct: number; unitPrice: Range; amount: Range; tax: Range }[];
    byStage: { stage: string; amount: Range }[];
    subtotal: Range; tax: Range; contingency: Range; total: Range;
  };
}

export const FORMATS = ['pdf_plan', 'svg_plan', 'pdf_report', 'xlsx', 'dxf', 'gltf', 'json'] as const;
export type Format = (typeof FORMATS)[number];

/** FR-EXP-15: in every exported document. */
export const DISCLAIMER =
  'Preliminary design for discussion only - not for construction. Dimensions, areas and costs are indicative; ' +
  'structural, soil and foundation information is advisory. Have a licensed architect and structural engineer check the design before building.';

export const WATERMARK = 'HouseVision Free - preliminary';

/** 12.5 -> 12'6" (feet and inches, to the nearest inch). */
export function ftIn(feet: number): string {
  const total = Math.round(feet * 12);
  const sign = total < 0 ? '-' : '';
  const a = Math.abs(total);
  return `${sign}${Math.floor(a / 12)}'${a % 12}"`;
}

/** Paise -> "Rs 12,34,567" (Indian grouping, whole rupees). */
export function rupees(paise: number): string {
  const r = Math.round(paise / 100);
  const s = String(Math.abs(r));
  const last3 = s.slice(-3), rest = s.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${r < 0 ? '-' : ''}Rs ${grouped}`;
}

export const versionLine = (s: Snapshot) =>
  `Design version ${s.version.number}${s.version.label ? ` (${s.version.label})` : ''}${s.version.approvedAt ? ', approved' : ''}`;
export const dateLine = (s: Snapshot) => `Exported ${s.exportedAt.slice(0, 16).replace('T', ' ')} UTC`;

/** A file name made only of safe characters. */
export function fileStem(s: Snapshot): string {
  const name = s.project.name.normalize('NFKD').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'design';
  return `${name}-v${s.version.number}`;
}
