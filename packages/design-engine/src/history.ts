import type { Layout } from './types';
import { apply, CommandError, type Command } from './commands';

export interface Entry { seq: number; actor: string; command: Command; inverse: Command }

export type UndoResult =
  | { status: 'done'; layout: Layout; entry: Entry }
  | { status: 'empty' }
  /** Someone else changed or removed what this entry touched; the entry is dropped and the layout is unchanged. */
  | { status: 'conflict'; entry: Entry; error: CommandError };

/**
 * Undo/redo per actor (FR-EDT-19: at least the last 100 actions; with collaborators, undo reverses only your own).
 * Inverses hold absolute values (old position, old size...), so undoing an older action after other people's edits
 * restores what that action changed and leaves their later changes alone. If the target no longer exists the undo
 * is reported as a conflict instead of guessing.
 */
export class History {
  private done: Entry[] = [];
  private undone = new Map<string, Entry[]>();
  private seq = 0;

  constructor(readonly limitPerActor = 100) {}

  /** Apply a command for an actor and record it. Throws CommandError and records nothing if it cannot apply. */
  execute(layout: Layout, command: Command, actor: string): { layout: Layout; entry: Entry } {
    const r = apply(layout, command);
    const entry = { seq: ++this.seq, actor, command, inverse: r.inverse };
    this.push(entry);
    this.undone.delete(actor); // a new action ends the redo chain
    return { layout: r.layout, entry };
  }

  undo(layout: Layout, actor: string): UndoResult {
    const i = this.lastIndex(actor);
    if (i < 0) return { status: 'empty' };
    const entry = this.done.splice(i, 1)[0];
    try {
      const r = apply(layout, entry.inverse);
      // Redo re-applies whatever undoes the undo, computed against the state at undo time.
      const redo: Entry = { seq: entry.seq, actor, command: r.inverse, inverse: entry.inverse };
      this.undone.set(actor, [...(this.undone.get(actor) ?? []), redo]);
      return { status: 'done', layout: r.layout, entry };
    } catch (error) {
      if (error instanceof CommandError) return { status: 'conflict', entry, error };
      throw error;
    }
  }

  redo(layout: Layout, actor: string): UndoResult {
    const stack = this.undone.get(actor);
    const entry = stack?.pop();
    if (!entry) return { status: 'empty' };
    try {
      const r = apply(layout, entry.command);
      this.push({ seq: ++this.seq, actor, command: entry.command, inverse: r.inverse });
      return { status: 'done', layout: r.layout, entry };
    } catch (error) {
      if (error instanceof CommandError) return { status: 'conflict', entry, error };
      throw error;
    }
  }

  canUndo(actor: string) { return this.lastIndex(actor) >= 0; }
  canRedo(actor: string) { return (this.undone.get(actor)?.length ?? 0) > 0; }
  /** Newest first. */
  entries(actor?: string): Entry[] { return this.done.filter(e => !actor || e.actor === actor).reverse(); }

  private lastIndex(actor: string) {
    for (let i = this.done.length - 1; i >= 0; i--) if (this.done[i].actor === actor) return i;
    return -1;
  }
  private push(entry: Entry) {
    this.done.push(entry);
    const mine = this.done.filter(e => e.actor === entry.actor);
    if (mine.length > this.limitPerActor) this.done.splice(this.done.indexOf(mine[0]), 1);
  }
}
