import type { Command } from '@housevision/design-engine';
import type { Role } from '../../entities/project';

/** Frames from realtime-gateway (packages/contracts/schemas/realtime.v1.json, ADR-028). */
export interface Viewer { connId: string; userId: string; role: Role; selection: string | null; floor?: number }
export interface LiveChange { type: 'change'; projectId: string; designId: string; revision: number; command: Command; actorId: string; clientId?: string }
export type Frame =
  | { type: 'ready'; connId: string }
  | { type: 'joined'; designId: string; projectId: string }
  | { type: 'presence'; designId: string; viewers: Viewer[] }
  | LiveChange
  | { type: 'event'; name: string; projectId: string; designId?: string }
  | { type: 'error'; message: string; designId?: string }
  | { type: 'notification'; unread: number }
  | { type: 'pong' };

/** live: connected and watching; connecting: (re)connecting; offline: given up for now (signed out, removed). */
export type LiveStatus = 'connecting' | 'live' | 'offline';
export type LiveListener = (f: Frame | { type: 'status'; status: LiveStatus; reason?: string }) => void;

/** Close codes from the gateway (services/realtime-gateway/src/hub.ts). */
const UNAUTHORIZED = 4401, FORBIDDEN = 4403, PROTOCOL = 4400;
const TOKEN_CHECK_MS = 30_000;

export interface LiveOptions {
  url: string;
  /** A usable access token (refreshed when near expiry), or null when signed out. */
  token: () => Promise<string | null>;
  WebSocketImpl?: typeof WebSocket;
  setTimer?: typeof setTimeout;
  random?: () => number;
}

/**
 * One WebSocket to realtime-gateway for the whole tab. Designs are watched by reference count, so two panels of
 * one page share a room. It reconnects with backoff and joins again, and sends a fresh token before the old one
 * expires. Nothing here edits a design: edits are commands to design-svc.
 */
export class LiveClient {
  private ws: WebSocket | null = null;
  private watched = new Map<string, number>();
  /** Holders that want the connection without watching a design: the unread notification count (FR-NOT-07). */
  private holds = 0;
  private selections = new Map<string, { selection: string | null; floor?: number }>();
  private listeners = new Set<LiveListener>();
  private attempt = 0;
  private sentToken: string | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private tokenTimer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  status: LiveStatus = 'offline';
  connId: string | null = null;

  constructor(private readonly o: LiveOptions) {}

  on(f: LiveListener) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }

  /** Start watching a design; the returned function stops. */
  watch(designId: string): () => void {
    this.watched.set(designId, (this.watched.get(designId) ?? 0) + 1);
    if (this.ready()) this.frame({ type: 'join', designId });
    else this.connect();
    return () => {
      const n = (this.watched.get(designId) ?? 1) - 1;
      if (n > 0) { this.watched.set(designId, n); return; }
      this.watched.delete(designId);
      this.selections.delete(designId);
      if (this.ready()) this.frame({ type: 'leave', designId });
      if (!this.wanted()) this.close();
    };
  }

  /** Stay connected while signed in, for frames about the user rather than a design; the returned function lets go. */
  hold(): () => void {
    this.holds++;
    if (!this.ready()) this.connect();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
      if (!this.wanted()) this.close();
    };
  }

  private wanted() { return this.watched.size > 0 || this.holds > 0; }

  /** Show the others what is selected here (FR-COL-16). */
  select(designId: string, selection: string | null, floor?: number) {
    const prev = this.selections.get(designId);
    if (prev && prev.selection === selection && prev.floor === floor) return;
    this.selections.set(designId, { selection, ...(floor !== undefined ? { floor } : {}) });
    if (this.ready() && this.watched.has(designId)) this.frame({ type: 'select', designId, selection, ...(floor !== undefined ? { floor } : {}) });
  }

  private ready() { return this.ws?.readyState === 1 && this.connId !== null; }

  private connect() {
    if (this.ws || this.retry) return;
    this.stopped = false;
    this.setStatus('connecting');
    const WS = this.o.WebSocketImpl ?? globalThis.WebSocket;
    if (!WS) { this.setStatus('offline', 'live updates are not supported here'); return; }
    let ws: WebSocket;
    try { ws = new WS(this.o.url); } catch { this.later(); return; }
    this.ws = ws;
    ws.onopen = () => { void this.hello(ws); };
    ws.onmessage = e => this.receive(String(e.data));
    ws.onclose = e => this.onClose(ws, e.code, e.reason);
    ws.onerror = () => { /* onclose follows */ };
  }

  private async hello(ws: WebSocket) {
    const token = await this.o.token().catch(() => null);
    if (ws !== this.ws) return;
    if (!token) { this.stop('signed out'); return; }
    this.sentToken = token;
    ws.send(JSON.stringify({ type: 'hello', token }));
  }

  private receive(text: string) {
    let f: Frame;
    try { f = JSON.parse(text) as Frame; } catch { return; }
    if (f.type === 'ready') {
      this.connId = f.connId;
      this.attempt = 0;
      for (const designId of this.watched.keys()) {
        this.frame({ type: 'join', designId });
        const s = this.selections.get(designId);
        if (s) this.frame({ type: 'select', designId, ...s });
      }
      clearInterval(this.tokenTimer);
      this.tokenTimer = setInterval(() => { void this.renew(); }, TOKEN_CHECK_MS);
      this.setStatus('live');
    }
    for (const l of [...this.listeners]) l(f);
  }

  /** The access token lives about 5 minutes; send the new one as soon as the session has refreshed it. */
  private async renew() {
    const token = await this.o.token().catch(() => null);
    if (!token) { this.stop('signed out'); return; }
    if (token !== this.sentToken && this.ready()) { this.sentToken = token; this.frame({ type: 'auth', token }); }
  }

  private onClose(ws: WebSocket, code: number, reason: string) {
    if (ws !== this.ws) return;
    this.ws = null;
    this.connId = null;
    clearInterval(this.tokenTimer);
    if (this.stopped || !this.wanted()) { this.setStatus('offline'); return; }
    if (code === FORBIDDEN || code === PROTOCOL) { this.stop(reason || 'disconnected'); return; }
    // 4401: the token ran out or was refused; the next hello asks the session for a fresh one.
    if (code === UNAUTHORIZED) this.sentToken = null;
    this.later();
  }

  private later() {
    this.setStatus('connecting');
    const base = Math.min(15_000, 1000 * 2 ** this.attempt++);
    const delay = base / 2 + (this.o.random ?? Math.random)() * base / 2;
    this.retry = (this.o.setTimer ?? setTimeout)(() => { this.retry = undefined; this.connect(); }, delay);
  }

  private stop(reason: string) {
    this.stopped = true;
    this.close();
    this.setStatus('offline', reason);
  }

  private close() {
    clearTimeout(this.retry);
    this.retry = undefined;
    clearInterval(this.tokenTimer);
    const ws = this.ws;
    this.ws = null;
    this.connId = null;
    ws?.close(1000);
    if (!this.stopped) this.setStatus('offline');
  }

  private frame(m: object) { this.ws?.send(JSON.stringify(m)); }

  private setStatus(status: LiveStatus, reason?: string) {
    if (status === this.status && !reason) return;
    this.status = status;
    for (const l of [...this.listeners]) l({ type: 'status', status, ...(reason ? { reason } : {}) });
  }
}

let shared: LiveClient | null = null;
/** The tab's client, on the page's own origin (nginx or Vite proxy /realtime to realtime-gateway). */
export function liveClient(token: () => Promise<string | null>): LiveClient {
  shared ??= new LiveClient({ url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/realtime`, token });
  return shared;
}
/** Tests start each page with a fresh client. */
export function resetLiveClient() { shared = null; }
