import { describe, it, expect } from 'vitest';
import { emptyForm, fromDocument, movePriority, toDocument, type RequirementDocument } from '../src/entities/requirement/model';

describe('requirement form model', () => {
  it('converts the form to a document with paise and numbers, and back', () => {
    const { document, errors } = toDocument({ ...emptyForm(), budgetRupees: '4500000', extras: ['puja'] });
    expect(errors).toEqual({});
    expect(document).toMatchObject({
      unit: 'ft', plot: { width: 30, depth: 50 }, builtUpArea: 1500, floors: 2, budgetPaise: 450_000_000,
      rooms: { bedrooms: 3, bathrooms: 2, attachedBathrooms: 1, kitchens: 1, parkingSlots: 1, extras: ['puja'], minSizes: {}, floorPlacements: [] },
      priorities: ['budget', 'space', 'light', 'vastu'],
    });
    expect(fromDocument(document!)).toMatchObject({ budgetRupees: '4500000', extras: ['puja'], floors: '2' });
  });

  it('keeps fields the form does not show (minimum sizes, placements, setback override)', () => {
    const base = toDocument(emptyForm()).document! as RequirementDocument;
    base.rooms.minSizes = { bedroom: 120 };
    base.rooms.floorPlacements = [{ room: 'bedroom', floor: 0 }];
    base.setbackOverride = { front: 4, rear: 3, left: 2, right: 2, justification: 'corner plot approved by the authority' };
    const { document } = toDocument(fromDocument(base), base);
    expect(document!.rooms.minSizes).toEqual({ bedroom: 120 });
    expect(document!.rooms.floorPlacements).toEqual([{ room: 'bedroom', floor: 0 }]);
    expect(document!.setbackOverride).toEqual(base.setbackOverride);
  });

  it('reports each bad field', () => {
    const { document, errors } = toDocument({ ...emptyForm(), plotWidth: '', floors: '6', bedrooms: '1.5', attachedBathrooms: '3', bathrooms: '2' });
    expect(document).toBeUndefined();
    expect(Object.keys(errors).sort()).toEqual(['attachedBathrooms', 'bedrooms', 'floors', 'plotWidth']);
  });

  it('ranks priorities with up and down moves', () => {
    expect(movePriority(['budget', 'space', 'light', 'vastu'], 'light', -1)).toEqual(['budget', 'light', 'space', 'vastu']);
    expect(movePriority(['budget', 'space', 'light', 'vastu'], 'budget', -1)).toEqual(['budget', 'space', 'light', 'vastu']);
  });
});
