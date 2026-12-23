import { describe, it, expect } from 'vitest';
import { apply, commandsBetween, type Command, type Layout } from '@housevision/design-engine';
import { itemNames } from '../src/entities/design';
import { runLine } from '../src/features/edit-design/command-line';
import { describeDifferences, highlights } from '../src/features/edit-design/compare';
import { boxOf, forbiddenLayers, inBox, measure, moveGroup, ortho, placeFor, removeGroup, snapPoint } from '../src/features/edit-design/tools';
import {
  buildModel, cutView, eye, lineCut, sectionPlane, sectionThrough, startPose, walkStep, DIMENSIONS, EYE_HEIGHT,
} from '../src/entities/design/model3d';

const base = (): Layout => ({
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{
    level: 0,
    rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 10, d: 12 }, { id: 'bed', type: 'bedroom', x: 15, y: 5, w: 10, d: 12 }],
    openings: [{ id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 3, width: 3 }, { id: 'd2', kind: 'door', room: 'hall', side: 'right', offset: 4, width: 3 }],
    items: [{ id: 'sofa', kind: 'sofa-3', x: 10, y: 8, rotation: 0 }, { id: 's1', kind: 'socket', x: 6, y: 6, rotation: 0 }, { id: 's2', kind: 'socket', x: 14, y: 6, rotation: 0 }],
    notes: [{ id: 'n1', x: 20, y: 30, text: 'Garden' }],
  }],
});
const run = (l: Layout, c: Command) => apply(l, c).layout;
const all = { structure: true, openings: true, materials: true, furniture: true, electrical: true, plumbing: true, annotations: true };

describe('editor tools (FR-EDT-11, 25, 26)', () => {
  it('keeps a move straight in ortho mode', () => {
    expect(ortho(5, 2)).toEqual({ x: 5, y: 0 });
    expect(ortho(-1, -3)).toEqual({ x: 0, y: -3 });
  });

  it('snaps points to corners and wall middles first, then to the grid', () => {
    const f = base().floors[0];
    expect(snapPoint(f, { x: 15.4, y: 5.3 }, { grid: 1, walls: true })).toEqual({ x: 15, y: 5, snapped: true });
    expect(snapPoint(f, { x: 10.2, y: 16.8 }, { grid: 1, walls: true })).toEqual({ x: 10, y: 17, snapped: true }); // wall middle
    expect(snapPoint(f, { x: 8.3, y: 30.6 }, { grid: 0.5, walls: true })).toEqual({ x: 8.5, y: 30.5, snapped: false });
    expect(measure({ x: 0, y: 0 }, { x: 3, y: 4 })).toEqual({ distance: 5, dx: 3, dy: 4 });
  });

  it('picks whole rooms, openings, and items and notes by their centre, from shown layers only', () => {
    const f = base().floors[0];
    const every = new Set(['rooms', 'openings', 'items', 'notes'] as const);
    expect(inBox(f, boxOf({ x: 4, y: 4 }, { x: 16, y: 18 }), every).sort()).toEqual(['d1', 'd2', 'hall', 's1', 's2', 'sofa']);
    expect(inBox(f, boxOf({ x: 4, y: 4 }, { x: 16, y: 18 }), new Set(['items'] as const)).sort()).toEqual(['s1', 's2', 'sofa']);
    expect(inBox(f, boxOf({ x: 19, y: 29 }, { x: 21, y: 31 }), every)).toEqual(['n1']);
  });

  it('moves and removes a group as one undoable command; doors go with their rooms', () => {
    const l = base(), f = l.floors[0];
    const mv = moveGroup(f, new Set(['hall', 'sofa', 'n1', 'd1']), 1, -1)!;
    expect(mv).toMatchObject({ type: 'batch', label: 'Move 3 items' });
    const after = run(l, mv);
    expect(after.floors[0].rooms[0]).toMatchObject({ x: 6, y: 4 });
    expect(after.floors[0].items![0]).toMatchObject({ x: 11, y: 7 });
    expect(after.floors[0].notes![0]).toMatchObject({ x: 21, y: 29 });
    const rm = removeGroup(f, new Set(['hall', 'd1', 's1']))!;
    const gone = run(l, rm);
    expect(gone.floors[0].rooms.map(r => r.id)).toEqual(['bed']);
    expect(gone.floors[0].openings).toEqual([]);
    expect(apply(gone, apply(l, rm).inverse).layout).toStrictEqual(l);
    expect(moveGroup(f, new Set(['d1']), 1, 1)).toBeNull();
  });

  it('tells which layers a command would change that the user may not edit', () => {
    const l = base();
    const designer = { ...all, structure: false, openings: false, electrical: false, plumbing: false };
    expect(forbiddenLayers(l, { type: 'updateItem', itemId: 'sofa', x: 2 }, designer)).toEqual([]);
    expect(forbiddenLayers(l, { type: 'updateItem', itemId: 's1', x: 2 }, designer)).toEqual(['electrical']);
    expect(forbiddenLayers(l, { type: 'removeRoom', roomId: 'hall' }, designer).sort()).toEqual(['openings', 'structure']);
  });

  it('places new items in the selected room, else in the middle of the floor', () => {
    const l = base();
    expect(placeFor(l, l.floors[0], 'bed')).toEqual({ x: 20, y: 11 });
    expect(placeFor(l, l.floors[0], null)).toEqual({ x: 15, y: 11 });
  });
});

describe('command line (FR-EDT-20)', () => {
  const line = (text: string, l = base()) => runLine(text, l, l.floors[0], itemNames(l));
  const cmd = (text: string, l = base()) => { const r = line(text, l); if (r.kind !== 'command') throw new Error(`${r.kind}: ${'message' in r ? r.message : ''}`); return r; };

  it('moves by names people see, by a distance or to a point', () => {
    expect(cmd('MOVE Bedroom 2 -1').command).toEqual({ type: 'moveRoom', roomId: 'bed', x: 17, y: 4 });
    expect(cmd("moveto living 6' 7.5").command).toEqual({ type: 'moveRoom', roomId: 'hall', x: 6, y: 7.5 });
    expect(cmd('move socket 2 1 0').command).toEqual({ type: 'updateItem', itemId: 's2', x: 15, y: 6 });
    expect(cmd('MOVE note 1 1,1').command).toEqual({ type: 'updateNote', noteId: 'n1', x: 21, y: 31 });
    expect(line('MOVE door 1 of living 1 1')).toMatchObject({ kind: 'error', message: expect.stringContaining('along its wall') });
    expect(line('MOVE garage 1 1')).toMatchObject({ kind: 'error', message: expect.stringContaining('No room') });
  });

  it('sizes rooms carrying their doors, adds rooms, places and turns items, pins notes', () => {
    const dim = cmd('DIM living 8 10');
    expect(run(base(), dim.command).floors[0].rooms[0]).toMatchObject({ w: 8, d: 10 });
    expect(run(base(), dim.command).floors[0].openings[1]).toMatchObject({ offset: 4 });
    expect(line('DIM living 1 10')).toMatchObject({ kind: 'error' });
    const add = cmd('ADD study 8 9');
    expect(add.command).toMatchObject({ type: 'addRoom', room: { type: 'study', w: 8, d: 9 } });
    expect(cmd('PLACE double bed 20 11').command).toMatchObject({ type: 'addItem', item: { kind: 'bed-double', x: 20, y: 11, rotation: 0 } });
    expect(cmd('place wc').command).toMatchObject({ type: 'addItem', item: { kind: 'wc' } });
    expect(line('PLACE jacuzzi')).toMatchObject({ kind: 'error' });
    expect(cmd('ROTATE Three-seat sofa').command).toEqual({ type: 'updateItem', itemId: 'sofa', rotation: 90 });
    expect(cmd('NOTE 4,6 Septic tank, keep 10 ft clear').command).toMatchObject({ type: 'addNote', note: { x: 4, y: 6, text: 'Septic tank, keep 10 ft clear' } });
    expect(cmd('RENAME bedroom as Master bedroom').command).toEqual({ type: 'updateRoom', roomId: 'bed', name: 'Master bedroom' });
  });

  it('removes, measures, undoes and helps; every command it makes is a valid engine command', () => {
    for (const t of ['DEL Garden', 'DEL note 1', 'del socket 1', 'DELETE door 2 of living', 'del bedroom']) {
      const r = line(t);
      if (t === 'DEL Garden') { expect(r.kind).toBe('error'); continue; }
      expect(r.kind).toBe('command');
      if (r.kind === 'command') expect(() => run(base(), r.command)).not.toThrow();
    }
    expect(line('DIST 0 0 3 4')).toEqual({ kind: 'info', message: 'Distance 5′ (3′ across, 4′ deep).' });
    expect(line('undo')).toEqual({ kind: 'undo' });
    expect(line('help')).toMatchObject({ kind: 'info', message: expect.stringContaining('MOVE') });
    expect(line('fly away')).toMatchObject({ kind: 'error' });
  });
});

describe('comparing versions (FR-EDT-45)', () => {
  it('describes every difference in words and marks each side', () => {
    const a = base();
    const b = [
      { type: 'moveRoom', roomId: 'bed', x: 15, y: 6 },
      { type: 'removeItem', itemId: 's1' },
      { type: 'addItem', floor: 0, item: { id: 'wc1', kind: 'wc', x: 20, y: 10, rotation: 0 } },
      { type: 'updateItem', itemId: 'sofa', rotation: 90 },
      { type: 'updateRoom', roomId: 'hall', name: 'Hall' },
      { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' },
      { type: 'updateNote', noteId: 'n1', text: 'Lawn' },
    ].reduce((l, c) => run(l, c as Command), a);
    const d = describeDifferences(a, b);
    expect(d.map(x => x.text).sort()).toEqual([
      'Bedroom: moved', 'Hall: renamed', 'Note 1: text changed', 'Placed wc', 'Removed socket', 'Roof: material chosen', 'Three-seat sofa: turned',
    ].sort());
    const m = highlights(d);
    expect(m.from.get('s1')).toBe('removed');
    expect(m.to.get('wc1')).toBe('added');
    expect(m.to.get('bed')).toBe('changed');
    expect(m.from.has('wc1')).toBe(false);
    // And restoring the earlier one undoes every difference.
    expect(describeDifferences(commandsBetween(b, a).reduce(run, b), a)).toEqual([]);
  });
});

describe('3D additions (FR-EDT-05, 06, 08, 36)', () => {
  const m = buildModel(base());

  it('draws furniture as blocks of its height and service points as discs, and can leave them out', () => {
    const sofa = m.boxes.find(b => b.id === '0:sofa:item')!;
    expect(sofa.size).toEqual([7, 2.8, 3]);
    expect(sofa.center).toEqual([10, 1.4, -8]);
    expect(m.boxes.find(b => b.id === '0:s1:item')!.size[1]).toBeLessThan(0.1);
    expect(buildModel(base(), { items: false }).boxes.some(b => b.kind === 'item')).toBe(false);
  });

  it('cuts along any line, keeping the side to its left, and finds the line through two picked points', () => {
    // A line along the plot width through its middle, like "across" but chosen freely.
    const s = { mode: 'line' as const, angle: 0, position: 0.5 };
    const p = sectionPlane(s, m.bounds)!;
    const keeps = (x: number, y: number) => p.normal[0] * x + p.normal[2] * -y + p.constant >= 0;
    expect(keeps(15, 30)).toBe(true); // rear half
    expect(keeps(15, 10)).toBe(false);
    expect(lineCut(s, m.bounds).ends).toEqual([{ x: 0, y: 20 }, { x: 30, y: 20 }]);
    const picked = sectionThrough({ x: 0, y: 0 }, { x: 30, y: 40 }, m.bounds);
    expect(picked.angle).toBeCloseTo(53.1, 1);
    expect(picked.position).toBeCloseTo(0.5, 6);
    const back = sectionThrough({ x: 30, y: 40 }, { x: 0, y: 0 }, m.bounds);
    expect(back.angle).toBe(picked.angle); // the same line whichever end is picked first
    expect(back.position).toBeCloseTo(picked.position, 9);
    const ends = lineCut(picked, m.bounds).ends!;
    expect(ends[0].x).toBeCloseTo(0, 1); expect(ends[1].y).toBeCloseTo(40, 1); // the angle is rounded to 0.1°
  });

  it('looks straight at a cut from the removed side', () => {
    const v = cutView({ mode: 'across', position: 0.5 }, m.bounds)!;
    expect(v.target[2]).toBeCloseTo(-20, 6);
    expect(v.position[2]).toBeGreaterThan(v.target[2]); // from the front, the removed side
    expect(cutView({ mode: 'horizontal', position: 0.5 }, m.bounds)).toBeNull();
  });

  it('walks at eye level from the entrance, turning and staying on the plot', () => {
    const p = startPose(base());
    expect(p).toEqual({ level: 0, x: 10, z: -11, yaw: 0 });
    expect(eye(p).position).toEqual([10, EYE_HEIGHT, -11]);
    const f = walkStep(p, { forward: 1, strafe: 0, turn: 0 }, 1, base().plot);
    expect(f.z).toBeCloseTo(-16, 6); // 5 ft towards the rear
    const t = walkStep(p, { forward: 0, strafe: 0, turn: 1 }, 1.2, base().plot);
    expect(t.yaw).toBeCloseTo(Math.PI / 2, 6); // a quarter turn left in 1.2 s
    const far = walkStep(p, { forward: -1, strafe: 0, turn: 0 }, 60, base().plot);
    expect(far.z).toBe(-0.5); // stopped at the front edge
    expect(eye({ ...p, level: 1 }).position[1]).toBe(DIMENSIONS.floorHeight + EYE_HEIGHT);
  });
});
