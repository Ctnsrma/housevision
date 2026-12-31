import { describe, it, expect } from 'vitest';
// @ts-expect-error plain ESM script without types
import { probes, EXCLUDED, contractOperations } from '../idor.mjs';

/** A stand-in for the Owner's world: every id and token is a placeholder, so the probe table can be built offline. */
function placeholderWorld(): unknown {
  const handler: ProxyHandler<object> = {
    get: (_t, k) => k === Symbol.toPrimitive ? () => '00000000-0000-4000-8000-000000000000' : new Proxy({}, handler),
  };
  return new Proxy({}, handler);
}

describe('IDOR probe coverage (ADR-036)', () => {
  const ops: string[] = contractOperations();
  const table = probes(placeholderWorld()) as Record<string, unknown>;

  it('every contract operation with an id in its path is probed or excluded with a reason', () => {
    expect(ops.length).toBeGreaterThan(50);
    expect(ops.filter(op => !(op in table) && !(op in EXCLUDED))).toEqual([]);
  });
  it('probes and exclusions name only real operations, and never both', () => {
    expect(Object.keys(table).filter(op => !ops.includes(op))).toEqual([]);
    expect(Object.keys(EXCLUDED).filter(op => !ops.includes(op))).toEqual([]);
    expect(Object.keys(EXCLUDED).filter(op => op in table)).toEqual([]);
    for (const why of Object.values(EXCLUDED)) expect(String(why).length).toBeGreaterThan(20);
  });
});
