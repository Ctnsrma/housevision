import { describe, it, expect } from 'vitest';
import { validateCommand } from '@housevision/contracts';
import { apply, changedLayers, commandsBetween, CommandError, diffLayouts, generate, type Command, type Layout } from '../src';
import { good } from './fixtures';

const run = (l: Layout, ...cs: Command[]) => cs.reduce((x, c) => apply(x, c).layout, l);
/** Same document, whatever the order of elements within a floor. */
const norm = (l: Layout) => ({
  ...l,
  floors: [...l.floors].sort((a, b) => a.level - b.level).map(f => ({
    ...f,
    rooms: [...f.rooms].sort((a, b) => a.id.localeCompare(b.id)),
    openings: [...f.openings].sort((a, b) => a.id.localeCompare(b.id)),
    ...(f.items ? { items: [...f.items].sort((a, b) => a.id.localeCompare(b.id)) } : {}),
    ...(f.notes ? { notes: [...f.notes].sort((a, b) => a.id.localeCompare(b.id)) } : {}),
  })),
});
const restores = (from: Layout, to: Layout) => {
  const cs = commandsBetween(from, to);
  const out = run(from, ...cs);
  expect(norm(out)).toStrictEqual(norm(to));
  expect(diffLayouts(out, to)).toEqual([]);
  const batch: Command = { type: 'batch', commands: cs.length ? cs : [{ type: 'setEntrance', roomId: to.entranceRoomId }], label: 'Restore' };
  expect(validateCommand(batch)).toEqual({ ok: true });
  // Restoring is one edit, and undoing it gives the layout back exactly.
  const r = apply(from, batch);
  expect(apply(r.layout, r.inverse).layout).toStrictEqual(from);
  return cs;
};

const edited = () => run(good(),
  { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 },
  { type: 'updateRoom', roomId: 'living', name: 'Hall' },
  { type: 'setFinish', surface: 'floor', roomId: 'bed1', material: 'marble' },
  { type: 'removeOpening', openingId: 'w0' },
  { type: 'addRoom', floor: 0, room: { id: 'kit', type: 'kitchen', x: 3, y: 17, w: 10, d: 8 } },
  { type: 'addOpening', floor: 0, opening: { id: 'dk', kind: 'door', room: 'kit', side: 'front', offset: 2, width: 3 } },
  { type: 'addItem', floor: 0, item: { id: 'sofa', kind: 'sofa-3', x: 10, y: 10, rotation: 0 } },
  { type: 'addItem', floor: 0, item: { id: 'sock', kind: 'socket', x: 4, y: 6, rotation: 0 } },
  { type: 'addNote', floor: 0, note: { id: 'n1', x: 5, y: 5, text: 'Check' } },
  { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' },
  { type: 'addFloor', level: 1 },
);

describe('comparing layouts (FR-EDT-45)', () => {
  it('lists every added, removed and changed element with the fields that differ', () => {
    const d = diffLayouts(good(), edited());
    const by = (element: string, id: string) => d.find(c => c.element === element && c.id === id);
    expect(by('room', 'bed1')).toMatchObject({ change: 'changed', fields: ['y', 'floorFinish'], layers: ['structure', 'materials'], level: 0 });
    expect(by('room', 'living')).toMatchObject({ change: 'changed', fields: ['name'] });
    expect(by('room', 'kit')).toMatchObject({ change: 'added' });
    expect(by('opening', 'w0')).toMatchObject({ change: 'removed', layers: ['openings'] });
    expect(by('item', 'sofa')).toMatchObject({ change: 'added', layers: ['furniture'] });
    expect(by('item', 'sock')).toMatchObject({ layers: ['electrical'] });
    expect(by('note', 'n1')).toMatchObject({ layers: ['annotations'] });
    expect(by('finish', 'roof')).toMatchObject({ change: 'added', level: null });
    expect(by('floor', '1')).toMatchObject({ change: 'added' });
    expect(diffLayouts(good(), good())).toEqual([]);
  });

  it('tells which permission layers an edit touched (ROLES.md Matrix 2)', () => {
    const l = good();
    expect([...changedLayers(l, run(l, { type: 'setFinish', surface: 'floor', roomId: 'bed1', material: 'marble' }))]).toEqual(['materials']);
    expect([...changedLayers(l, run(l, { type: 'setEntrance', roomId: 'bed1' }))]).toEqual(['openings']);
    // Removing a room takes its openings too, so both layers are touched.
    expect([...changedLayers(l, run(l, { type: 'removeRoom', roomId: 'bed1' }))].sort()).toEqual(['openings', 'structure']);
    const withTap = run(l, { type: 'addItem', floor: 0, item: { id: 't', kind: 'tap', x: 1, y: 1, rotation: 0 } });
    expect([...changedLayers(withTap, run(withTap, { type: 'updateItem', itemId: 't', x: 2 }))]).toEqual(['plumbing']);
    expect(changedLayers(l, run(l, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 5 })).size).toBe(0); // no change at all
  });
});

describe('restoring a version (FR-EDT-44)', () => {
  it('turns one layout into another with ordinary commands, both ways', () => {
    restores(good(), edited());
    restores(edited(), good());
    expect(commandsBetween(good(), good())).toEqual([]);
  });

  it('handles rooms that moved floor, openings that moved room, and a removed entrance room', () => {
    const a = run(good(), { type: 'addFloor', level: 1 });
    const b = run(a,
      { type: 'removeRoom', roomId: 'bed1' },
      { type: 'addRoom', floor: 1, room: { id: 'bed1', type: 'bedroom', x: 17, y: 5, w: 10, d: 12 } },
      { type: 'updateOpening', openingId: 'w0', room: 'living', side: 'left', offset: 2 },
      { type: 'addRoom', floor: 0, room: { id: 'hall', type: 'living', x: 17, y: 5, w: 10, d: 12 } },
      { type: 'updateOpening', openingId: 'd1', room: 'hall', side: 'left' },
      { type: 'setEntrance', roomId: 'hall' },
      { type: 'removeRoom', roomId: 'living' },
    );
    restores(a, b);
    restores(b, a);
  });

  it('restores between two generated designs of the same plot, which share no element ids by chance', () => {
    const rules = {
      setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: { bedroom: 100, living: 120, kitchen: 50, bathroom: 30, stair: 40 },
      circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35, minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000 },
    };
    const request = {
      requirement: {
        plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame' as const,
        rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'separate' as const, parkingSlots: 1, extras: ['puja'], minSizes: {}, floorPlacements: [] },
      },
      rules, site: { northDeg: 0, roadSides: ['front' as const] }, preferences: { priorities: ['space' as const, 'light' as const], vastu: false },
      seed: 3, settings: { populationSize: 16, generations: 12, islands: 1 },
    };
    const [a, b] = generate(request).candidates.map(c => c.layout);
    expect(b).toBeDefined();
    restores(a, b);
    restores(b, a);
    expect(() => commandsBetween(a, { ...b, plot: { ...b.plot, width: 31 } })).toThrow(CommandError);
  });
});
