import { validate, type Layout } from '@housevision/design-engine';
import type { EstimateData, Snapshot } from '../src/render/index.js';

export const layout: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 15 }, entranceRoomId: 'hall',
  floors: [
    {
      level: 0,
      rooms: [
        { id: 'hall', type: 'living', x: 5, y: 5, w: 12, d: 16 },
        { id: 'bath', type: 'bathroom', x: 17, y: 5, w: 6, d: 8 },
        { id: 'kit', type: 'kitchen', x: 17, y: 13, w: 8, d: 8, name: 'Kitchen & store' },
        { id: 'st', type: 'stair', x: 5, y: 21, w: 6, d: 10 },
      ],
      openings: [
        { id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 4, width: 3 },
        { id: 'd2', kind: 'door', room: 'hall', side: 'right', offset: 2, width: 3 },
        { id: 'd3', kind: 'door', room: 'hall', side: 'right', offset: 10, width: 3 },
        { id: 'w1', kind: 'window', room: 'hall', side: 'left', offset: 4, width: 4 },
        { id: 'w2', kind: 'window', room: 'kit', side: 'rear', offset: 2, width: 3 },
      ],
      items: [{ id: 'sofa', kind: 'sofa-3', x: 10, y: 15, rotation: 0 }],
      notes: [{ id: 'n1', x: 8, y: 8, text: 'Keep the pooja corner here' }],
    },
    {
      level: 1,
      rooms: [
        { id: 'bed', type: 'bedroom', x: 5, y: 5, w: 12, d: 14 },
        { id: 'st1', type: 'stair', x: 5, y: 21, w: 6, d: 10 },
      ],
      openings: [{ id: 'd4', kind: 'door', room: 'bed', side: 'rear', offset: 2, width: 3 }],
    },
  ],
};

const r = (low: number, likely: number, high: number) => ({ low, likely, high });
export const estimate: EstimateData = {
  id: '5b3f2f0e-5e40-4c4c-9a55-7f1a1a1a1a1a', priceDate: '2026-12-01', catalogVersion: 'IN@1', stale: false, contingencyPct: 10,
  total: r(20_00_000_00, 24_00_000_00, 29_00_000_00),
  result: {
    placeholderPrices: true, builtUpAreaSqft: 600,
    lines: [
      { stage: 'structure', item: 'cement', name: 'Cement', quantity: 220.4, unit: 'bag', basis: '0.4 bag/sqft', wastagePct: 3, unitPrice: r(38000, 40000, 43000), amount: r(85_00_000, 88_00_000, 95_00_000), tax: r(23_00_000, 24_00_000, 26_00_000) },
      { stage: 'masonry', item: 'bricks', name: 'Bricks <red>', quantity: 9000, unit: 'nos', basis: 'walls', wastagePct: 5, unitPrice: r(800, 900, 1000), amount: r(75_00_000, 85_00_000, 95_00_000), tax: r(4_00_000, 4_00_000, 5_00_000) },
    ],
    byStage: [{ stage: 'structure', amount: r(85_00_000, 88_00_000, 95_00_000) }, { stage: 'masonry', amount: r(75_00_000, 85_00_000, 95_00_000) }],
    subtotal: r(1_60_00_000, 1_73_00_000, 1_90_00_000), tax: r(27_00_000, 28_00_000, 31_00_000), contingency: r(18_00_000, 20_00_000, 22_00_000), total: r(20_00_000_00, 24_00_000_00, 29_00_000_00),
  },
};

export function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    project: { id: '11111111-1111-4111-8111-111111111111', name: 'Sharma House (Ludhiana)', region: 'IN-PB-LDH' },
    design: { id: '22222222-2222-4222-8222-222222222222', reqVersionId: null },
    version: {
      id: '33333333-3333-4333-8333-333333333333', number: 3, label: 'After site visit', createdAt: '2026-12-27T09:00:00.000Z', approvedAt: null,
      layout, validation: validate(layout, { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 2, minRoomArea: {} }),
    },
    requirement: { document: { unit: 'ft', plot: { width: 30, depth: 40 }, builtUpArea: 1200, floors: 2, budgetPaise: 40_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame', style: 'modern', priorities: ['cost', 'light', 'privacy', 'vastu'], vastu: true, rooms: { bedrooms: 1, bathrooms: 1, kitchens: 1, attachedBathrooms: 0, livingDining: 'combined', parkingSlots: 0, extras: ['puja'] } } },
    site: { northDeg: 15, roadSides: ['front'], soil: { soilType: { value: 'clayey', assumed: true } }, advisory: 'ADVISORY: check with a structural engineer.' },
    estimate,
    exportedAt: '2026-12-28T10:30:00.000Z',
    watermark: false,
    options: {},
    ...over,
  };
}
