import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { useSession } from '../src/shared/api';

afterEach(() => {
  cleanup();
  localStorage.clear();
  useSession.setState({ status: 'unknown', accessToken: null, expiresAt: 0 });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// jsdom may lack PointerEvent; without it Testing Library drops the button and coordinates of pointer events.
globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent;
