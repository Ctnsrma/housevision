import type { Layout } from './types';
import { apply, CommandError, type Applied, type Command } from './commands';
import { diffLayouts } from './diff';

/** What a change touched, one key per element ("room:k1", "finish:roof", "entrance"). */
export function touched(before: Layout, after: Layout): Set<string> {
  return new Set(diffLayouts(before, after).map(c => (c.element === 'entrance' ? 'entrance' : `${c.element}:${c.id}`)));
}

export type RebaseResult =
  | { ok: true; result: Applied }
  | { ok: false; reason: 'overlap'; elements: string[] }
  | { ok: false; reason: 'refused'; error: CommandError };

/**
 * FR-COL-17 (ADR-028): put a command made on `base` on top of `head`, which others changed in the meantime. It goes
 * through when it touches different elements than their changes did; then nobody's change is lost and every client
 * ends with the server's head. If both touched the same element, or the command no longer applies (its room was
 * removed), it is refused and the client reloads. Commands hold absolute values, so applying one to the newer head
 * changes exactly what it changed on the old one.
 */
export function rebase(base: Layout, head: Layout, command: Command): RebaseResult {
  let mine: Applied;
  try { mine = apply(base, command); } catch (e) {
    if (e instanceof CommandError) return { ok: false, reason: 'refused', error: e };
    throw e;
  }
  const theirs = touched(base, head);
  const clash = (keys: Set<string>) => [...keys].filter(k => theirs.has(k));
  let overlap = clash(touched(base, mine.layout));
  if (overlap.length) return { ok: false, reason: 'overlap', elements: overlap };
  let result: Applied;
  try { result = apply(head, command); } catch (e) {
    if (e instanceof CommandError) return { ok: false, reason: 'refused', error: e };
    throw e;
  }
  // A command can change nothing on the old layout yet undo their change on the new one (setting a room back to
  // where it was): judge it by what it does to the head as well.
  overlap = clash(touched(head, result.layout));
  if (overlap.length) return { ok: false, reason: 'overlap', elements: overlap };
  return { ok: true, result };
}

/** The layout as it was before the given commands, from the head after them: their inverses, newest first. */
export function rewind(head: Layout, inverses: readonly Command[]): Layout {
  return [...inverses].reverse().reduce((l, inv) => apply(l, inv).layout, head);
}
