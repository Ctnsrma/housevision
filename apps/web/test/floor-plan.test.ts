import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { labelSize } from '../src/entities/design/FloorPlan';
import { humanize } from '../src/shared/lib/format';

const room = (type: string, w: number, d = 12) => ({ id: 'r', type, x: 0, y: 0, w, d });

describe('floor plan labels', () => {
  it('shrinks a long label to fit a narrow room, and caps short ones', () => {
    const size = labelSize(room('living_dining', 9.5)); // "Living + dining", 15 characters
    expect(size * 0.6 * 15).toBeLessThanOrEqual(8.5 + 1e-9);
    expect(labelSize(room('stair', 10))).toBe(2.2);
  });
});

it('keeps hidden panels hidden whatever display their class sets', () => {
  // jsdom does not lay out CSS, so check the rule itself: the design page hides the plan while 3D is open.
  expect(readFileSync('src/app/styles.css', 'utf8')).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});

it('writes construction types the way people do', () => {
  expect(['rcc_frame', 'load_bearing'].map(humanize)).toEqual(['RCC frame', 'Load bearing']);
});
