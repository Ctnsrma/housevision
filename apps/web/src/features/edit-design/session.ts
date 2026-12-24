import { apply, CommandError, evaluate, History, type Command, type DesignEvaluation, type EvaluationContext, type Layout, type Scores, type ValidationResult } from '@housevision/design-engine';
import { ApiError, describeError } from '../../shared/api';

export interface Head { revision: number; layout: Layout }
export interface Saved { revision: number; validation: ValidationResult; scores: Scores; rebased?: boolean }
export interface SessionIO {
  /** clientId marks this session's own changes when they come back live (ADR-028). */
  send(baseRevision: number, command: Command, clientId: string): Promise<Saved>;
  /** The server's current layout, after a refusal or a conflict. */
  reload(): Promise<Head>;
  onSaved?(head: Head, evaluation: DesignEvaluation): void;
}
export interface SessionState {
  layout: Layout; revision: number; evaluation: DesignEvaluation;
  status: 'saved' | 'saving' | 'retrying';
  notice: string | null;
  canUndo: boolean; canRedo: boolean;
}

const ME = 'me';
/** The gateway allows 100 requests a minute per user, so a burst of edits goes out as one batch. */
const INTERVAL_MS = 750;
const MAX_BATCH = 500; // command.v1.json
const retryable = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status === 429 || e.status >= 500);

/**
 * One editing session on a design (ADR-021). Commands apply here at once, with the same engine the service runs, and
 * are saved in order in the background (FR-EDT-42). The service has the last word: when it refuses, the session goes
 * back to the server's layout and says so.
 */
export class EditSession {
  private history = new History(200);
  private queue: Command[] = [];
  private inFlight = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastSent = -Infinity;
  private failures = 0;
  private listeners = new Set<() => void>();
  private state: SessionState;
  /** Someone else saved while ours were on the way: take the server's head once ours are saved. */
  private behind = false;
  private syncing = false;
  /** This editing session (a tab), so its own changes are recognised when they come back live. */
  readonly clientId = `tab-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;

  constructor(head: Head, private readonly context: EvaluationContext, private readonly io: SessionIO, private readonly intervalMs = INTERVAL_MS) {
    this.state = { layout: head.layout, revision: head.revision, evaluation: evaluate(head.layout, context), status: 'saved', notice: null, canUndo: false, canRedo: false };
  }

  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  getState = () => this.state;
  get pending() { return this.inFlight || this.queue.length > 0; }

  execute(command: Command): boolean {
    try {
      this.changed(this.history.execute(this.state.layout, command, ME).layout, command);
      return true;
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      this.set({ notice: e.message });
      return false;
    }
  }

  undo() { this.step('undo'); }
  redo() { this.step('redo'); }
  private step(kind: 'undo' | 'redo') {
    const r = this.history[kind](this.state.layout, ME);
    if (r.status === 'done') this.changed(r.layout, kind === 'undo' ? r.entry.inverse : r.entry.command);
    else if (r.status === 'conflict') this.set({ notice: `Cannot ${kind} that change: ${r.error.message}` });
  }

  /**
   * Take a newer layout from the server, unless there are edits of our own on the way. Undo history is kept: it
   * holds only this person's changes, with absolute values, so it still applies (FR-COL-19).
   */
  adopt(head: Head) {
    if (!this.pending && head.revision > this.state.revision) this.replace(head, null, true);
  }

  /**
   * A change someone saved, from realtime-gateway (FR-COL-14). The next one in order is applied here at once; after
   * a gap, or while our own are on the way, the session catches up from the server instead (FR-COL-17).
   */
  remote(change: { revision: number; command: Command; clientId?: string }) {
    if (change.clientId === this.clientId || change.revision <= this.state.revision) return;
    if (!this.pending && change.revision === this.state.revision + 1) {
      try {
        const layout = apply(this.state.layout, change.command).layout;
        const evaluation = evaluate(layout, this.context);
        this.set({ layout, revision: change.revision, evaluation });
        this.io.onSaved?.({ revision: change.revision, layout }, evaluation);
        return;
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
      }
    }
    this.behind = true;
    if (!this.pending) void this.catchUp();
  }

  /** Load the server's head, which has our saved changes and everyone else's. */
  private async catchUp() {
    if (this.syncing) return;
    this.syncing = true;
    try {
      const head = await this.io.reload();
      if (this.pending) return; // new edits meanwhile; caught up after they are saved
      this.behind = false;
      if (head.revision >= this.state.revision) this.replace(head, null, true);
    } catch {
      // Offline: the next live change or save tries again.
    } finally { this.syncing = false; }
  }
  dismiss() { this.set({ notice: null }); }

  /** Send what is waiting now; used before leaving, and by the Retry button. */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.inFlight && this.queue.length) void this.save();
  }
  /** Resolves once everything is saved; rejects if saving is failing. */
  async settled(): Promise<void> {
    this.flush();
    while (this.pending) {
      if (this.state.status === 'retrying') throw new ApiError({ title: 'Your changes are not saved yet', status: 0 });
      await new Promise<void>(resolve => { const off = this.subscribe(() => { off(); resolve(); }); });
    }
  }

  private changed(layout: Layout, command: Command) {
    this.queue.push(command);
    this.set({ layout, evaluation: evaluate(layout, this.context), notice: null, status: this.failures ? 'retrying' : 'saving' });
    this.schedule(Math.max(0, this.lastSent + this.intervalMs - Date.now()));
  }

  private schedule(delay: number) {
    if (this.inFlight || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.save(); }, delay);
  }

  private async save() {
    if (this.inFlight || !this.queue.length) return;
    const sending = this.queue.splice(0, MAX_BATCH);
    this.inFlight = true;
    this.lastSent = Date.now();
    try {
      const r = await this.io.send(this.state.revision, sending.length === 1 ? sending[0] : { type: 'batch', commands: sending }, this.clientId);
      this.inFlight = false;
      this.failures = 0;
      if (r.rebased) this.behind = true; // the server put ours on top of someone else's
      if (this.queue.length) { this.set({ revision: r.revision, status: 'saving' }); this.schedule(this.intervalMs); return; }
      const evaluation = { ...this.state.evaluation, validation: r.validation, scores: r.scores };
      this.set({ revision: r.revision, evaluation, status: 'saved' });
      if (this.behind) { void this.catchUp(); return; }
      this.io.onSaved?.({ revision: r.revision, layout: this.state.layout }, evaluation);
    } catch (e) {
      if (retryable(e)) {
        this.queue.unshift(...sending);
        this.inFlight = false;
        this.failures++;
        this.set({ status: 'retrying' });
        this.schedule(Math.min(15_000, 1000 * 2 ** this.failures));
        return;
      }
      const why = e instanceof ApiError && e.status === 409
        ? 'Someone else changed the same thing at the same time, so your last change was not saved. You are now seeing the latest version.'
        : `Your last change was not saved: ${describeError(e)}`;
      try {
        const head = await this.io.reload();
        this.queue = [];
        this.inFlight = false;
        this.failures = 0;
        this.replace(head, why);
      } catch {
        // Not even the current layout is reachable: keep the work on screen and try again.
        this.queue.unshift(...sending);
        this.inFlight = false;
        this.failures++;
        this.set({ status: 'retrying', notice: why });
        this.schedule(15_000);
      }
    }
  }

  private replace(head: Head, notice: string | null, keepHistory = false) {
    // After a refusal our unsaved edits are gone, and their inverses with them.
    if (!keepHistory) this.history = new History(200);
    this.set({ layout: head.layout, revision: head.revision, evaluation: evaluate(head.layout, this.context), status: 'saved', notice });
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch, canUndo: this.history.canUndo(ME), canRedo: this.history.canRedo(ME) };
    for (const f of [...this.listeners]) f();
  }
}
