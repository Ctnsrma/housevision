import type { Layout, Violation } from '@housevision/design-engine';
import { itemNames } from '../../entities/design';

/** FR-EDT-39: what is wrong and what to do about it, in plain words. Unknown codes fall back to the engine's text. */
export function explain(v: Violation, layout: Layout, names = itemNames(layout)): string {
  const a = names.get(v.refs[0]) ?? 'A room', b = names.get(v.refs[1]) ?? 'another room';
  switch (v.code) {
    case 'SETBACK': return `${a} crosses the setback line. Keep it inside the dashed boundary.`;
    case 'NO_BUILDABLE_AREA': return 'The setbacks leave no space to build on this plot.';
    case 'FAR': return 'The total floor area is more than this plot allows. Make some rooms smaller.';
    case 'OVERLAP': return `${a} and ${b} overlap. Move or resize one of them.`;
    case 'MIN_AREA': {
      const min = /below ([\d.]+) sq ft/.exec(v.message)?.[1];
      return `${a} is too small${min ? `: it needs at least ${min} sq ft` : ''}.`;
    }
    case 'NO_ENTRANCE': return 'The house has no entrance room on the ground floor. Select a room there and make it the main entrance.';
    case 'NO_ENTRANCE_DOOR': return `${a} is the entrance but has no door to the outside. Add one.`;
    case 'NO_STAIR': return `${/^Floor \d+/.exec(v.message)?.[0] ?? 'An upper floor'} has no stair. Add one above the stair below.`;
    case 'UNREACHABLE': return `${a} cannot be reached. Add a door that connects it to the rest of the floor.`;
    case 'OPENING_ROOM': return `${a} no longer belongs to a room on this floor. Remove it.`;
    case 'OPENING_BOUNDS': return `${a} runs past the end of its wall. Make it narrower or slide it back.`;
    case 'OPENING_STRADDLES': return `${a} sits across a wall junction. Slide it to one side.`;
    case 'OPENING_OVERLAP': return `${a} overlaps another door or window. Slide one of them.`;
    case 'WINDOW_INTERIOR': return `${a} looks into another room, not outside.`;
    case 'NO_EXTERIOR_WINDOW': return `${a} has no window to the outside. Add one on an outside wall.`;
    case 'STACKING': return `${a} has too little below it to stand on. Move it over the floor below.`;
    case 'STAIR_ALIGNMENT': return `${a} is not directly above the stair below. Line them up.`;
    case 'PASS_THROUGH': return `${a} is used as a way through to another room.`;
    case 'ATTACHED_BATHROOM': return `${a} must share a wall and a door with ${names.get(v.refs[1]) ?? 'its bedroom'}.`;
    case 'ENTRANCE_NOT_ON_ROAD': return 'The main entrance does not face a road. Put its door on a road side.';
    case 'PARKING_FLOOR': return `${a} must be on the ground floor.`;
    case 'PARKING_ACCESS': return `${a} has no opening to the road. Add a door on a road side.`;
    case 'WALL_NOT_SUPPORTED': return `A wall of ${a} has no wall under it, which load-bearing construction needs. Line it up with one below.`;
    default: return v.message;
  }
}
