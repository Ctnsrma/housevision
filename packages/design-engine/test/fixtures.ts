import type { Layout, RuleSet } from '../src';

export const rules: RuleSet = { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.5, minRoomArea: { bedroom: 90 } };

/**
 * Plot 30 x 40 ft, envelope x 3..27, y 5..37.
 *   living (3..17, 5..17) | bed1 (17..27, 5..17)
 * Front door and window in the living room's front wall, a door between them, a window in bed1's rear wall.
 */
export const good = (): Layout => ({
  schemaVersion: 1,
  plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'living',
  floors: [{
    level: 0,
    rooms: [{ id: 'living', type: 'living', x: 3, y: 5, w: 14, d: 12 }, { id: 'bed1', type: 'bedroom', x: 17, y: 5, w: 10, d: 12 }],
    openings: [
      { id: 'd0', kind: 'door', room: 'living', side: 'front', offset: 2, width: 3.5 },
      { id: 'w0', kind: 'window', room: 'living', side: 'front', offset: 8, width: 4 },
      { id: 'd1', kind: 'door', room: 'living', side: 'right', offset: 4, width: 3 },
      { id: 'w1', kind: 'window', room: 'bed1', side: 'rear', offset: 3, width: 4 },
    ],
  }],
});
