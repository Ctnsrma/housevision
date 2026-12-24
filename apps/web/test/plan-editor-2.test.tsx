import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { apply, evaluate, type Command, type EvaluationContext, type Layout } from '@housevision/design-engine';
import { DesignPage } from '../src/pages/DesignPage';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const D = '33333333-3333-4333-8333-333333333333';
// Two rooms side by side sharing the wall at x = 15, a socket in the hall. Plot 30 x 40.
const start: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{
    level: 0,
    rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 10, d: 12 }, { id: 'keep', type: 'store', x: 15, y: 5, w: 10, d: 12 }],
    openings: [{ id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 3, width: 3 }, { id: 'd2', kind: 'door', room: 'hall', side: 'right', offset: 4, width: 3 }],
    items: [{ id: 'sock', kind: 'socket', x: 6, y: 6, rotation: 0 }],
  }],
};
const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };
const version = { id: 'v1', designId: D, number: 1, label: 'First', valid: true, hardViolations: 0, source: 'saved', revision: 0, createdBy: 'u', createdAt: '2026-12-20T10:00:00.000Z' };
// An older version with the store further back: restoring it changes the room layer.
const older = { ...version, id: 'v0', number: 0, label: 'Sketch', createdAt: '2026-12-19T10:00:00.000Z' };
const olderLayout: Layout = { ...start, floors: [{ ...start.floors[0], rooms: start.floors[0].rooms.map(r => (r.id === 'keep' ? { ...r, y: 9 } : r)) }] };

/** The design service, running the real engine. Commands are recorded as sent, batches unpacked unless labelled. */
async function open(myRole: string) {
  useSession.getState().setTokens(tokens(1));
  const s = { layout: structuredClone(start), revision: 0, sent: [] as Command[] };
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
    [`GET /v1/designs/${D}/versions`]: () => ({ body: { items: [version, older], nextCursor: null } }),
    [`GET /v1/designs/${D}/versions/v0`]: () => ({ body: { ...older, layout: olderLayout, validation: evaluate(olderLayout, context).validation } }),
    [`GET /v1/designs/${D}/versions/v1`]: () => ({ body: { ...version, layout: start, validation: evaluate(start, context).validation } }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/designs/${D}`]}><Routes><Route path="/designs/:designId" element={<DesignPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole('heading', { name: 'Best match' });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Edit design' }));
  return { s, user };
}
const plan = () => screen.getByRole('group', { name: /Editable plan/ });
/** jsdom has no layout: one pixel is one foot and screen y grows downwards, so plan (x, y) is client (x, 40 - y). */
const on = (x: number, y: number) => ({ button: 0, clientX: x, clientY: 40 - y });
function dragBy(el: Element, dx: number, dy: number) {
  fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(plan(), { clientX: 10 + dx, clientY: 10 - dy });
  fireEvent.pointerUp(plan(), { clientX: 10 + dx, clientY: 10 - dy });
}
const versionItem = (n: number) => screen.getByText(new RegExp(`^Version ${n},`), { selector: 'strong' }).closest('li')!;
const rooms = (s: { layout: Layout }) => Object.fromEntries(s.layout.floors[0].rooms.map(r => [r.id, r]));

describe('plan editor, second part (FR-EDT)', () => {
  it('lets a Designer place and turn furniture from the library, but not touch the electrics (FR-EDT-31, 36; Matrix 2)', async () => {
    const { s, user } = await open('designer');
    const lib = screen.getByRole('tablist', { name: 'Library' });
    expect(within(lib).getAllByRole('tab').map(t => t.textContent)).toEqual(['Furniture']);
    await user.click(screen.getByRole('button', { name: /^Store/ }));
    await user.click(screen.getByRole('button', { name: 'Place wardrobe' }));
    await waitFor(() => expect(s.sent.at(-1)).toMatchObject({ type: 'addItem', item: { kind: 'wardrobe', x: 20, y: 11, rotation: 0 } }));
    expect(screen.getByRole('heading', { name: 'Wardrobe' })).toBeInTheDocument();
    const wardrobe = screen.getByRole('button', { name: /^Wardrobe, furniture/ });
    fireEvent.keyDown(wardrobe, { key: 'r' });
    dragBy(wardrobe, 2, 0);
    await waitFor(() => expect(s.layout.floors[0].items!.find(i => i.kind === 'wardrobe')).toMatchObject({ x: 22, rotation: 90 }));
    // The socket is on the electrical layer: selectable, not movable.
    const socket = screen.getByRole('button', { name: /^Socket, electrical/ });
    dragBy(socket, 3, 0);
    expect(s.layout.floors[0].items!.find(i => i.id === 'sock')).toMatchObject({ x: 6 });
    expect(screen.getByRole('heading', { name: 'Socket' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove socket/ })).not.toBeInTheDocument();
  });

  it('opens the editor for a Technician, who pins a note with the note tool (FR-EDT-28)', async () => {
    const { s, user } = await open('technician');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    fireEvent.pointerDown(plan(), on(20.2, 30.1));
    await user.type(await screen.findByLabelText(/^Note at 20′ from the left, 30′ from the front/), 'Meter board here');
    await user.click(screen.getByRole('button', { name: 'Pin note' }));
    await waitFor(() => expect(s.sent.at(-1)).toMatchObject({ type: 'addNote', floor: 0, note: { x: 20, y: 30, text: 'Meter board here' } }));
    expect(screen.getByRole('button', { name: 'Note 1: Meter board here' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Library' })).toBeInTheDocument(); // electrical and plumbing
  });

  it('selects several with a box, moves them together as one undo step, and removes them (FR-EDT-11)', async () => {
    const { s, user } = await open('owner');
    fireEvent.pointerDown(plan(), on(4, 4));
    fireEvent.pointerMove(plan(), on(26, 18));
    fireEvent.pointerUp(plan(), on(26, 18));
    expect(screen.getByRole('heading', { name: '5 selected' })).toBeInTheDocument(); // 2 rooms, 2 doors, the socket
    dragBy(screen.getByRole('button', { name: /^Store/ }), 2, 0);
    await waitFor(() => expect(rooms(s).keep.x).toBe(17));
    expect(rooms(s).hall.x).toBe(7);
    expect(s.layout.floors[0].items![0].x).toBe(8);
    expect(s.sent.at(-1)).toMatchObject({ type: 'batch', label: 'Move 3 items' });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rooms(s).keep.x).toBe(15));
    await user.click(screen.getByRole('button', { name: 'Remove all' }));
    await waitFor(() => expect(s.layout.floors[0].rooms).toEqual([]));
    expect(s.layout.floors[0].items).toBeUndefined();
  });

  it('measures between snapped points, and keeps moves straight in ortho mode (FR-EDT-25, 26)', async () => {
    const { s, user } = await open('owner');
    await user.click(screen.getByRole('button', { name: 'Measure' }));
    fireEvent.pointerDown(plan(), on(5.3, 5.2));
    fireEvent.pointerMove(plan(), on(24.6, 16.6));
    fireEvent.pointerUp(plan(), on(24.6, 16.6));
    expect(screen.getByText(/Distance 23′ 4″: 20′ across, 12′ deep/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByText('Grid, snapping and layers'));
    await user.click(screen.getByLabelText(/^Ortho/));
    dragBy(screen.getByRole('button', { name: /^Store/ }), 3, 1);
    await waitFor(() => expect(rooms(s).keep).toMatchObject({ x: 18, y: 5 }));
  });

  it('runs typed commands through the same checks, and says why one is refused (FR-EDT-20)', async () => {
    const { s, user } = await open('architect');
    const cmd = screen.getByLabelText('Command');
    await user.type(cmd, 'MOVE Store 0 1{Enter}');
    await waitFor(() => expect(rooms(s).keep).toMatchObject({ x: 15, y: 6 }));
    expect(screen.getByRole('log', { name: 'Command results' })).toHaveTextContent('Moved Store.');
    await user.type(cmd, 'PLACE sofa{Enter}');
    expect(await screen.findByText(/would change the furniture layer, which your role cannot edit/)).toBeInTheDocument();
    expect(s.layout.floors[0].items).toHaveLength(1);
    await user.type(cmd, 'DIM Living 12 12{Enter}');
    await waitFor(() => expect(rooms(s).hall).toMatchObject({ w: 12, d: 12 }));
    await user.type(cmd, 'UNDO{Enter}');
    await waitFor(() => expect(rooms(s).hall).toMatchObject({ w: 10 }));
    await user.type(cmd, '{ArrowUp}{ArrowUp}');
    expect(cmd).toHaveValue('DIM Living 12 12');
  });

  it('gives doors and stairs a type from the component library (FR-EDT-32)', async () => {
    const { s, user } = await open('owner');
    await user.click(screen.getByRole('button', { name: /^Door 1 of Living/ }));
    await user.selectOptions(screen.getByLabelText('Door type'), 'Sliding door');
    await waitFor(() => expect(s.layout.floors[0].openings[0]).toMatchObject({ style: 'sliding-door', width: 5 }));
    await user.click(screen.getByRole('button', { name: /^Store/ }));
    await user.selectOptions(screen.getByLabelText('Room type'), 'Stair');
    await user.selectOptions(await screen.findByLabelText('Staircase type'), 'Dog-legged');
    await waitFor(() => expect(rooms(s).keep).toMatchObject({ type: 'stair', style: 'dog-legged-stair' }));
  });

  it('compares a saved version with the plan now and restores it as one undoable edit (FR-EDT-44, 45)', async () => {
    const { s, user } = await open('owner');
    dragBy(screen.getByRole('button', { name: /^Store/ }), 0, 2);
    await waitFor(() => expect(rooms(s).keep.y).toBe(7));
    await screen.findByText(/^Version 1,/, { selector: 'strong' });
    await user.click(within(versionItem(1)).getByRole('button', { name: 'Compare with now' }));
    expect(await screen.findByText('Store: moved')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Later plan with 1 marked' })).toBeInTheDocument();
    await user.click(within(versionItem(1)).getByRole('button', { name: 'Restore' }));
    await user.click(await screen.findByRole('button', { name: 'Restore this version' }));
    await waitFor(() => expect(s.layout).toEqual(start));
    expect(s.sent.at(-1)).toMatchObject({ type: 'batch', label: 'Restore version 1' });
    expect(screen.getByText(/Restored version 1, “first”/)).toBeInTheDocument();
    expect(await screen.findByText('These two are the same.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rooms(s).keep.y).toBe(7));
  });

  it('refuses a restore that would change layers the role cannot edit', async () => {
    const { s, user } = await open('designer');
    await screen.findByText(/^Version 0,/, { selector: 'strong' });
    await user.click(within(versionItem(1)).getByRole('button', { name: 'Restore' }));
    await user.click(await screen.findByRole('button', { name: 'Restore this version' }));
    expect(await screen.findByText(/already the same as version 1/)).toBeInTheDocument();
    await user.click(within(versionItem(0)).getByRole('button', { name: 'Restore' }));
    await user.click(await screen.findByRole('button', { name: 'Restore this version' }));
    expect(await screen.findByText(/would change the structure layer, which your role cannot edit/)).toBeInTheDocument();
    expect(s.sent).toEqual([]);
  });
});
