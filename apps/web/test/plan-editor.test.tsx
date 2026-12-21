import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { apply, evaluate, type Command, type EvaluationContext, type Layout, type Violation } from '@housevision/design-engine';
import { itemNames } from '../src/entities/design';
import { explain } from '../src/features/edit-design/explain';
import { DesignPage } from '../src/pages/DesignPage';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const D = '22222222-2222-4222-8222-222222222222';
// Two rooms side by side sharing the wall at x = 15, inside the 5/3/3/3 setbacks.
const start: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{
    level: 0,
    rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 10, d: 12 }, { id: 'keep', type: 'store', x: 15, y: 5, w: 10, d: 12 }],
    openings: [{ id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 3, width: 3 }, { id: 'd2', kind: 'door', room: 'hall', side: 'right', offset: 4, width: 3 }],
  }],
};
const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };

/** The design service, running the real engine. */
async function open(myRole: string) {
  useSession.getState().setTokens(tokens(1));
  const s = { layout: start, revision: 0, sent: [] as Command[], versions: [] as unknown[] };
  fakeGateway({
    'GET /v1/projects/p': () => ({ body: { id: 'p', name: 'House', myRole, state: 'active', status: 'designs_generated' } }),
    [`GET /v1/designs/${D}`]: () => {
      const e = evaluate(s.layout, context);
      return { body: { id: D, projectId: 'p', focus: 'best-match', scores: e.scores, metrics: e.metrics, totalArea: 240, valid: e.validation.valid, context,
        head: { revision: s.revision, layout: s.layout, validation: e.validation, updatedAt: '' } } };
    },
    [`POST /v1/designs/${D}/commands`]: ({ body }) => {
      s.layout = apply(s.layout, body.command).layout;
      s.sent.push(...(body.command.type === 'batch' && !body.command.label ? body.command.commands : [body.command]));
      return { body: { revision: ++s.revision, inverse: body.command, totalArea: 240, ...evaluate(s.layout, context) } };
    },
    [`POST /v1/designs/${D}/versions`]: ({ body }) => { s.versions.push({ body, layout: s.layout }); return { status: 201, body: { id: 'v', number: 1, label: body.label ?? null } }; },
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/designs/${D}`]}><Routes><Route path="/designs/:designId" element={<DesignPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole('heading', { name: 'Best match' });
  return { s, user: userEvent.setup() };
}
const rooms = (s: { layout: Layout }) => Object.fromEntries(s.layout.floors[0].rooms.map(r => [r.id, r]));
const plan = () => screen.getByRole('group', { name: /Editable plan/ });
/** jsdom has no layout, so the editor treats one pixel as one foot; screen y grows downwards. */
function dragBy(el: Element, dx: number, dy: number) {
  fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(plan(), { clientX: 10 + dx, clientY: 10 + dy });
  fireEvent.pointerUp(plan(), { clientX: 10 + dx, clientY: 10 + dy });
}

describe('plan editor (FR-EDT)', () => {
  it('moves a room by dragging, shows the broken rule at once, saves, and undoes from the keyboard', async () => {
    const { s, user } = await open('owner');
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    dragBy(screen.getByRole('button', { name: /^Store/ }), 4, -9); // 9 ft up on screen is towards the rear
    expect(screen.getByText(/Store crosses the setback line/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Store.*has a problem/ })).toBeInTheDocument();
    await screen.findByText('All changes saved');
    expect(rooms(s).keep).toMatchObject({ x: 19, y: 14 });
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(s.layout).toEqual(start), { timeout: 3000 });
    expect(screen.queryByText(/crosses the setback line/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => expect(rooms(s).keep.x).toBe(19), { timeout: 3000 });
  });

  it('drags a shared wall for both rooms, or one room when asked', async () => {
    const { s, user } = await open('architect');
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    await user.click(screen.getByRole('button', { name: /^Living/ }));
    dragBy(plan().querySelector('[data-wall="right"]')!, 2, 0);
    await waitFor(() => expect(rooms(s)).toMatchObject({ hall: { x: 5, w: 12 }, keep: { x: 17, w: 8 } }));
    await user.click(screen.getByRole('checkbox', { name: 'Move shared walls together' }));
    dragBy(plan().querySelector('[data-wall="right"]')!, -3, 0);
    await waitFor(() => expect(rooms(s)).toMatchObject({ hall: { w: 9 }, keep: { x: 17, w: 8 } }), { timeout: 3000 });
  });

  it('works without a mouse: select, nudge, type a size, add and delete', async () => {
    const { s, user } = await open('owner');
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    screen.getByRole('button', { name: /^Store/ }).focus();
    await user.keyboard('{ArrowRight}'); // focused but not selected: nothing happens
    await user.keyboard('{Enter}{ArrowRight}{ArrowUp}');
    const depth = screen.getByLabelText('Depth');
    await user.clear(depth); await user.type(depth, 'big{Enter}');
    expect(depth).toHaveAccessibleDescription(/Write a length/);
    await user.clear(depth); await user.type(depth, "10' 6\"{Enter}");
    await waitFor(() => expect(rooms(s).keep).toMatchObject({ x: 15.5, y: 5.5, w: 10, d: 10.5 }), { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Add window' }));
    expect(screen.getByRole('heading', { name: 'Window of Store' })).toBeInTheDocument(); // the new window is selected
    await user.click(screen.getByRole('button', { name: 'Remove window' }));
    screen.getByRole('button', { name: /^Store/ }).focus();
    await user.keyboard('{Enter}{Delete}');
    await waitFor(() => expect(Object.keys(rooms(s))).toEqual(['hall']), { timeout: 3000 });
  });

  it('locks and hides layers', async () => {
    const { s, user } = await open('owner');
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    await user.click(within(screen.getByRole('group', { name: 'Rooms layer' })).getByRole('checkbox', { name: 'Lock' }));
    dragBy(screen.getByRole('button', { name: /^Store/ }), 5, 0);
    expect(screen.getByLabelText('Width')).toBeDisabled();
    await user.click(within(screen.getByRole('group', { name: 'Doors and windows layer' })).getByRole('checkbox', { name: 'Show' }));
    expect(screen.queryByRole('button', { name: /^Door of/ })).not.toBeInTheDocument();
    expect(s.sent).toEqual([]);
  });

  it('gives a designer materials only', async () => {
    const { s, user } = await open('designer');
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    await user.selectOptions(screen.getByLabelText('Outside walls'), 'exposed-brick');
    dragBy(screen.getByRole('button', { name: /^Store/ }), 5, 0);
    expect(screen.queryByRole('button', { name: 'Remove room' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Floor material'), 'marble');
    await waitFor(() => expect(s.sent).toEqual([
      { type: 'setFinish', surface: 'exteriorWall', material: 'exposed-brick' }, { type: 'setFinish', surface: 'floor', roomId: 'keep', material: 'marble' },
    ]), { timeout: 3000 });
  });

  it('saves a named version that includes the last edit', async () => {
    const { s, user } = await open('owner');
    await user.click(await screen.findByRole('button', { name: 'Edit design' }));
    await user.type(screen.getByLabelText('Version name (optional)'), 'Bigger hall');
    dragBy(screen.getByRole('button', { name: /^Store/ }), 1, 0);
    await user.click(screen.getByRole('button', { name: 'Save version' }));
    expect(await screen.findByText(/Saved as version 1, “Bigger hall”/)).toBeInTheDocument();
    expect(s.versions).toEqual([{ body: { label: 'Bigger hall' }, layout: s.layout }]);
    expect(rooms(s).keep.x).toBe(16);
  });

  it('shows a viewer the plan and checks without editing', async () => {
    await open('viewer');
    expect(await screen.findByRole('img', { name: /Floor plan/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit design' })).not.toBeInTheDocument();
  });
});

describe('plain-language checks (FR-EDT-39)', () => {
  it('names rooms the way the plan does and never shows an id', () => {
    const l: Layout = { ...start, floors: [{ level: 0, openings: [{ id: 'w9', kind: 'window', room: 'bedroom-2', side: 'rear', offset: 0, width: 3 }],
      rooms: ['bedroom-1', 'bedroom-2'].map((id, i) => ({ id, type: 'bedroom', x: 5 + 9 * i, y: 5, w: 10, d: 10 })) }] };
    expect([...itemNames(l).values()]).toEqual(['Bedroom 1', 'Bedroom 2', 'Window of Bedroom 2']);
    const text = (code: string, message: string, ...refs: string[]) => explain({ code, message, refs, severity: 'hard' } as Violation, l);
    expect(text('OVERLAP', '', 'bedroom-1', 'bedroom-2')).toBe('Bedroom 1 and Bedroom 2 overlap. Move or resize one of them.');
    expect(text('MIN_AREA', 'Room bedroom-1 (bedroom) is below 102 sq ft', 'bedroom-1')).toMatch(/at least 102 sq ft/);
    for (const v of evaluate(l, { ...context, options: { entranceSides: ['front'] } } as EvaluationContext).validation.violations) expect(explain(v, l)).not.toMatch(/bedroom-\d|w9/);
  });
});
