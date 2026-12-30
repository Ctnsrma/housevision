// The k6 scripts cannot import the contracts, so this checks that what they send still matches them (ADR-035).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateCommand, validateRealtime } from '@housevision/contracts';
import { REQUIREMENTS } from '../seed.mjs';

const script = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const uuid = '00000000-0000-4000-8000-000000000000';

describe('load test requests', () => {
  it('send commands that command.v1 accepts', () => {
    for (const material of ['clay-roof-tile', null]) expect(validateCommand({ type: 'setFinish', surface: 'roof', material })).toEqual({ ok: true });
    for (const material of ['vitrified-tile', null]) expect(validateCommand({ type: 'setFinish', surface: 'floor', roomId: 'r1', material })).toEqual({ ok: true });
    expect(script('launch.js')).toContain("type: 'setFinish', surface: 'roof'");
    expect(script('editors.js')).toContain("type: 'setFinish', surface: 'floor', roomId");
  });

  it('send realtime frames and a clientId that realtime.v1 accepts', () => {
    for (const frame of [{ type: 'hello', token: 'x'.repeat(40) }, { type: 'auth', token: 'x'.repeat(40) }, { type: 'join', designId: uuid }]) {
      expect(validateRealtime('client', frame)).toEqual({ ok: true });
    }
    // editors.js: "vu<n>x<6 base-36 chars>_<ms>", the longest a 20-editor run makes.
    const clientId = `vu20x${'a'.repeat(6)}_${Date.now()}`;
    const change = { type: 'change', projectId: uuid, designId: uuid, revision: 2, actorId: uuid, clientId, command: { type: 'setFinish', surface: 'roof', material: null } };
    expect(validateRealtime('liveChange', change)).toEqual({ ok: true });
  });

  it('seed complete requirements within the Free plan', () => {
    expect(REQUIREMENTS.floors).toBeLessThanOrEqual(4);
    expect(Number.isInteger(REQUIREMENTS.budgetPaise)).toBe(true);
  });
});
