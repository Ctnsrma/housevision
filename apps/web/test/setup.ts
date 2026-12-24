import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { useSession } from '../src/shared/api';

// findBy/waitFor give up after 1 s by default; a busy machine (tools/test-all.sh runs everything at once) can need more.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  useSession.setState({ status: 'unknown', accessToken: null, expiresAt: 0 });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// jsdom may lack PointerEvent; without it Testing Library drops the button and coordinates of pointer events.
globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent;

// Pages open a live connection (ADR-028). By default it never connects in tests; live tests install their own.
class InertWebSocket extends EventTarget {
  static readonly CONNECTING = 0; static readonly OPEN = 1; static readonly CLOSING = 2; static readonly CLOSED = 3;
  readyState = 0;
  onopen = null; onmessage = null; onclose = null; onerror = null;
  constructor(readonly url: string) { super(); }
  send() { /* never connects */ }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = InertWebSocket as unknown as typeof WebSocket;
afterEach(async () => { (await import('../src/features/live/client')).resetLiveClient(); });
