import { useEffect, useRef, useState } from 'react';
import { accessToken } from '../../shared/api';
import { liveClient, type Frame, type LiveChange, type LiveStatus, type Viewer } from './client';

export interface LiveHandlers {
  /** A command someone saved (own echoes included; EditSession ignores those by clientId). */
  onChange?: (c: LiveChange) => void;
  /** A project event: refresh what it affects. */
  onEvent?: (name: string) => void;
  /** The gateway refused or dropped this design, e.g. the member was removed. */
  onError?: (message: string) => void;
}

/**
 * Watch a design live (FR-COL-14, 15, 16): who else is here, what they selected, and changes as they are saved.
 * `select` tells the others what is selected here.
 */
export function useLive(designId: string, handlers: LiveHandlers) {
  const client = liveClient(accessToken);
  const [status, setStatus] = useState<{ status: LiveStatus; reason?: string }>({ status: client.status });
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [connId, setConnId] = useState<string | null>(client.connId);
  const h = useRef(handlers);
  h.current = handlers;

  useEffect(() => {
    const off = client.on(f => {
      if (f.type === 'status') { setStatus({ status: f.status, reason: f.reason }); if (f.status !== 'live') setViewers([]); return; }
      const frame = f as Frame;
      if (frame.type === 'ready') setConnId(frame.connId);
      else if (frame.type === 'presence' && frame.designId === designId) setViewers(frame.viewers);
      else if (frame.type === 'change' && frame.designId === designId) h.current.onChange?.(frame);
      else if (frame.type === 'event') h.current.onEvent?.(frame.name);
      else if (frame.type === 'error' && (!frame.designId || frame.designId === designId)) h.current.onError?.(frame.message);
    });
    const unwatch = client.watch(designId);
    setConnId(client.connId);
    return () => { unwatch(); off(); };
  }, [client, designId]);

  return { ...status, viewers, connId, select: (selection: string | null, floor?: number) => client.select(designId, selection, floor) };
}

/**
 * Stay connected while signed in and hear the user's unread notification count as it changes (FR-NOT-07). Shares
 * the tab's one socket with useLive.
 */
export function useUserLive(enabled: boolean, onUnread: (unread: number) => void) {
  const h = useRef(onUnread);
  h.current = onUnread;
  useEffect(() => {
    if (!enabled) return;
    const client = liveClient(accessToken);
    const off = client.on(f => { if (f.type === 'notification') h.current(f.unread); });
    const release = client.hold();
    return () => { release(); off(); };
  }, [enabled]);
}

/** Same colour for the same person on every screen; names are always shown with it (WCAG 1.4.1). */
const COLOURS = ['#b5179e', '#0077b6', '#2a9d8f', '#e76f51', '#6a4c93', '#d62828', '#3a5a40', '#9c6644'];
export function personColour(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length];
}
