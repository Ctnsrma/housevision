import { diffLayouts, itemType, type Change, type Layout } from '@housevision/design-engine';
import { itemNames, type Highlight } from '../../entities/design';
import { humanize } from '../../shared/lib/format';

/** Comparing two layouts in words and on the plan (FR-EDT-45). */
export interface Difference { id: string; level: number | null; change: Change['change']; text: string }

const SURFACE: Record<string, string> = { exteriorWall: 'Outside walls', interiorWall: 'Inside walls', roof: 'Roof' };

function changedText(c: Change): string {
  const f = new Set(c.fields);
  const parts: string[] = [];
  if (f.has('level')) parts.push('moved to another floor');
  if (f.has('x') || f.has('y') || f.has('offset') || f.has('side') || f.has('room')) parts.push('moved');
  if (f.has('w') || f.has('d') || f.has('width')) parts.push('resized');
  if (f.has('rotation')) parts.push('turned');
  if (f.has('type') || f.has('kind')) parts.push('changed type');
  if (f.has('name')) parts.push('renamed');
  if (f.has('style')) parts.push(c.element === 'room' ? 'staircase type changed' : 'type changed');
  if (f.has('floorFinish')) parts.push('floor material changed');
  if (f.has('text')) parts.push('text changed');
  if (f.has('attachedTo')) parts.push('attached to another room');
  return parts.join(', ') || 'changed';
}

/** Each difference in plain words, using the names from the layout where the element exists. */
export function describeDifferences(from: Layout, to: Layout): Difference[] {
  const before = itemNames(from), after = itemNames(to);
  return diffLayouts(from, to).map(c => {
    const name = (c.change === 'removed' ? before : after).get(c.id) ?? before.get(c.id) ?? c.id;
    let text: string;
    switch (c.element) {
      case 'floor': text = `${c.change === 'added' ? 'Added' : 'Removed'} ${c.level === 0 ? 'the ground floor' : `floor ${c.level}`}`; break;
      case 'finish': text = `${SURFACE[c.id] ?? humanize(c.id)}: material ${c.change === 'added' ? 'chosen' : c.change === 'removed' ? 'cleared' : 'changed'}`; break;
      case 'entrance': text = `Main entrance moved to ${after.get(c.id) ?? c.id}`; break;
      case 'note': {
        const n = (c.change === 'removed' ? from : to).floors.flatMap(f => f.notes ?? []).find(x => x.id === c.id);
        text = c.change === 'changed' ? `${name}: ${changedText(c)}` : `${c.change === 'added' ? 'Added' : 'Removed'} note “${n?.text ?? ''}”`;
        break;
      }
      case 'item': {
        const kind = (c.change === 'removed' ? from : to).floors.flatMap(f => f.items ?? []).find(x => x.id === c.id)?.kind;
        const label = itemType(kind ?? '')?.name ?? name;
        text = c.change === 'added' ? `Placed ${label.toLowerCase()}` : c.change === 'removed' ? `Removed ${label.toLowerCase()}` : `${name}: ${changedText(c)}`;
        break;
      }
      default: text = c.change === 'added' ? `Added ${name}` : c.change === 'removed' ? `Removed ${name}` : `${name}: ${changedText(c)}`;
    }
    return { id: c.id, level: c.level, change: c.change, text };
  });
}

/**
 * What to mark on each side: the earlier plan shows what was removed or changed, the later one what was added or
 * changed. Floors, finishes and the entrance have no single shape, so they are only listed.
 */
export function highlights(diff: Difference[]): { from: Map<string, Highlight>; to: Map<string, Highlight> } {
  const from = new Map<string, Highlight>(), to = new Map<string, Highlight>();
  for (const d of diff) {
    if (d.change !== 'added') from.set(d.id, d.change);
    if (d.change !== 'removed') to.set(d.id, d.change);
  }
  return { from, to };
}
