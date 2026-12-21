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
