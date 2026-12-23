import { useState } from 'react';
import {
  itemType, material, materialsFor, SIDES, sideLine, style, stylesFor, type Command, type EditLayer, type Floor, type Item, type Layout, type Note,
  type Opening, type Room, type Rotation, type Side, type Surface,
} from '@housevision/design-engine';
import { asOne, feetInches, MIN_SIDE, newOpening, newRoom, parseFeet, resizeTo, sidesFor } from '../features/edit-design/geometry';
import type { EditSession } from '../features/edit-design/session';
import { Button, SelectField, TextField } from '../shared/ui';
import { humanize, sqft } from '../shared/lib/format';

const ROOM_TYPES = ['bedroom', 'bathroom', 'kitchen', 'living', 'dining', 'living_dining', 'study', 'puja', 'store', 'utility', 'balcony', 'guest', 'lounge', 'parking', 'corridor', 'stair'];
const SIDE_LABEL: Record<Side, string> = { front: 'Front wall', rear: 'Rear wall', left: 'Left wall', right: 'Right wall' };

export interface PropertiesProps {
  session: EditSession; layout: Layout; floor: Floor; names: ReadonlyMap<string, string>; selected: string | null;
  /** A box selection of several elements (FR-EDT-11). */
  group: ReadonlySet<string>;
  /** Layers that may change now: the role's, minus locked and hidden ones. */
  can: Readonly<Record<EditLayer, boolean>>;
  /** Runs a command after the layer check; false when refused. */
  exec: (c: Command) => boolean;
  onSelect: (id: string | null) => void; onRemove: () => void;
}

/** Exact values for the selected item (FR-EDT-13, 15..17, 27, 34); every gesture on the plan can also be done here. */
export function PlanProperties(p: PropertiesProps) {
  if (p.group.size > 1) return <GroupPanel {...p} />;
  const item = p.floor.items?.find(i => i.id === p.selected);
  if (item) return <ItemPanel key={item.id} {...p} item={item} />;
  const note = p.floor.notes?.find(n => n.id === p.selected);
  if (note) return <NotePanel key={note.id} {...p} note={note} />;
  const room = p.floor.rooms.find(r => r.id === p.selected);
  if (room) return <RoomPanel key={room.id} {...p} room={room} />;
  const opening = p.floor.openings.find(o => o.id === p.selected);
  const host = opening && p.floor.rooms.find(r => r.id === opening.room);
  if (opening && host) return <OpeningPanel key={opening.id} {...p} opening={opening} room={host} />;
  return <HousePanel {...p} />;
}

/** A length in feet, or feet and inches; applied on Enter or when leaving the field. */
function LengthField({ label, value, min, disabled, onCommit }: { label: string; value: number; min?: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const reset = () => { setText(null); setError(undefined); };
  const commit = () => {
    if (text === null || text === feetInches(value)) return reset();
    const v = parseFeet(text);
    if (v === null) return setError('Write a length such as 10.5 or 10′ 6″');
    if (min !== undefined && v < min) return setError(`At least ${feetInches(min)}`);
    reset();
    if (Math.abs(v - value) > 1e-6) onCommit(v);
  };
  return (
    <TextField label={label} value={text ?? feetInches(value)} error={error} disabled={disabled} onChange={e => setText(e.target.value)} onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') reset(); }} />
  );
}

function FinishField({ label, surface, value, disabled, onChange }: { label: string; surface: Surface; value: string | undefined; disabled: boolean; onChange: (id: string | null) => void }) {
  return (
    <div className="finish">
      <SelectField label={label} value={value ?? ''} disabled={disabled} onChange={e => onChange(e.target.value || null)}
        options={[{ value: '', label: 'Not chosen' }, ...materialsFor(surface).map(m => ({ value: m.id, label: m.name }))]} />
      <svg className="swatch" viewBox="0 0 1 1" aria-hidden="true"><rect width="1" height="1" fill={material(value)?.color ?? 'transparent'} /></svg>
    </div>
  );
}

function RoomPanel({ room: r, exec, layout, floor, names, can, onSelect, onRemove }: PropertiesProps & { room: Room }) {
  const { structure: canRooms, openings: canOpenings, materials: canMaterials } = can;
  const [name, setName] = useState<string | null>(null);
  const rename = () => {
    const next = name?.trim();
    setName(null);
    if (next !== undefined && next !== (r.name ?? '')) exec({ type: 'updateRoom', roomId: r.id, name: next || null });
  };
  const resize = (next: { w?: number; d?: number }) => exec(asOne(resizeTo(floor, r, { x: r.x, y: r.y, w: r.w, d: r.d, ...next }), 'Resize room'));
  const entrance = layout.entranceRoomId === r.id;
  return (
    <>
      <h2>{names.get(r.id)}</h2>
      <p className="hint">{sqft(Math.round(r.w * r.d))}{entrance ? ' · main entrance' : ''}</p>
      <div className="grid tight">
        <LengthField label="Width" value={r.w} min={MIN_SIDE} disabled={!canRooms} onCommit={w => resize({ w })} />
        <LengthField label="Depth" value={r.d} min={MIN_SIDE} disabled={!canRooms} onCommit={d => resize({ d })} />
        <LengthField label="From left" value={r.x} disabled={!canRooms} onCommit={x => exec({ type: 'moveRoom', roomId: r.id, x, y: r.y })} />
        <LengthField label="From front" value={r.y} disabled={!canRooms} onCommit={y => exec({ type: 'moveRoom', roomId: r.id, x: r.x, y })} />
      </div>
      <SelectField label="Room type" value={r.type} disabled={!canRooms} options={[...new Set([r.type, ...ROOM_TYPES])].map(t => ({ value: t, label: humanize(t) }))}
        onChange={e => exec({ type: 'updateRoom', roomId: r.id, roomType: e.target.value })} />
      {r.type === 'stair' && <TypeField label="Staircase type" kind="stair" value={r.style} disabled={!canRooms}
        onChange={v => exec({ type: 'updateRoom', roomId: r.id, style: v })} />}
      <TextField label="Name (optional)" value={name ?? r.name ?? ''} maxLength={80} disabled={!canRooms} onChange={e => setName(e.target.value)} onBlur={rename}
        onKeyDown={e => { if (e.key === 'Enter') rename(); }} />
      <FinishField label="Floor material" surface="floor" value={r.floorFinish} disabled={!canMaterials}
        onChange={m => exec({ type: 'setFinish', surface: 'floor', roomId: r.id, material: m })} />
      {canOpenings && (['door', 'window'] as const).map(kind => (
        <AddOpening key={kind} kind={kind} floor={floor} room={r}
          onAdd={o => { if (exec({ type: 'addOpening', floor: floor.level, opening: o })) onSelect(o.id); }} />
      ))}
      <div className="actions">
        {canRooms && floor.level === 0 && !entrance && <Button variant="secondary" onClick={() => exec({ type: 'setEntrance', roomId: r.id })}>Make main entrance</Button>}
        {canRooms && <Button variant="danger" onClick={onRemove}>Remove room</Button>}
      </div>
    </>
  );
}

function AddOpening({ kind, floor, room, onAdd }: { kind: Opening['kind']; floor: Floor; room: Room; onAdd: (o: Opening) => void }) {
  const sides = sidesFor(floor, room, kind);
  const [picked, setPicked] = useState<Side>();
  const side = picked && sides.includes(picked) ? picked : sides[0];
  if (!side) return <p className="hint">No free {kind === 'window' ? 'outside wall' : 'wall'} for another {kind}.</p>;
  return (
    <div className="add-item">
      <SelectField label={`Add a ${kind}`} value={side} options={sides.map(s => ({ value: s, label: SIDE_LABEL[s] }))} onChange={e => setPicked(e.target.value as Side)} />
      <Button variant="secondary" onClick={() => { const o = newOpening(floor, room, kind, side); if (o) onAdd(o); }}>Add {kind}</Button>
    </div>
  );
}

function OpeningPanel({ opening: o, room, exec, names, can, onRemove }: PropertiesProps & { opening: Opening; room: Room }) {
  const canOpenings = can.openings;
  const update = (next: { side?: Side; offset?: number; width?: number; style?: string | null }) => exec({ type: 'updateOpening', openingId: o.id, ...next });
  const toSide = (side: Side) => {
    const L = sideLine(room, side);
    update({ side, offset: Math.max(0, (L.to - L.from - o.width) / 2) });
  };
  return (
    <>
      <h2>{names.get(o.id)}</h2>
      <TypeField label={o.kind === 'door' ? 'Door type' : 'Window type'} kind={o.kind} value={o.style} disabled={!canOpenings}
        onChange={v => {
          // A new type brings its usual width, if the wall has room for it.
          const w = style(v ?? undefined)?.width, room0 = sideLine(room, o.side), fits = w !== undefined && o.offset + w <= room0.to - room0.from;
          update({ style: v, ...(fits && w !== o.width ? { width: w } : {}) });
        }} />
      <SelectField label="Wall" value={o.side} disabled={!canOpenings} options={SIDES.map(s => ({ value: s, label: SIDE_LABEL[s] }))} onChange={e => toSide(e.target.value as Side)} />
      <div className="grid tight">
        <LengthField label="Width" value={o.width} min={1} disabled={!canOpenings} onCommit={width => update({ width })} />
        <LengthField label={o.side === 'front' || o.side === 'rear' ? 'From left corner' : 'From front corner'} value={o.offset} min={0} disabled={!canOpenings} onCommit={offset => update({ offset })} />
      </div>
      {canOpenings && <div className="actions"><Button variant="danger" onClick={onRemove}>Remove {o.kind}</Button></div>}
    </>
  );
}

function HousePanel({ exec, layout, floor, can, onSelect }: PropertiesProps) {
  const { structure: canRooms, materials: canMaterials } = can;
  const [type, setType] = useState('store');
  const finish = (surface: Exclude<Surface, 'floor'>, label: string) => (
    <FinishField label={label} surface={surface} value={layout.finishes?.[surface]} disabled={!canMaterials} onChange={m => exec({ type: 'setFinish', surface, material: m })} />
  );
  const add = () => { const r = newRoom(layout, floor, type); if (exec({ type: 'addRoom', floor: floor.level, room: r })) onSelect(r.id); };
  return (
    <>
      <h2>Whole house</h2>
      <p className="hint">Select a room, door, window, item or note on the plan to edit it.</p>
      {finish('exteriorWall', 'Outside walls')}
      {finish('interiorWall', 'Inside walls')}
      {finish('roof', 'Roof')}
      {canRooms && (
        <div className="add-item">
          <SelectField label="Add a room" value={type} options={ROOM_TYPES.map(t => ({ value: t, label: humanize(t) }))} onChange={e => setType(e.target.value)} />
          <Button variant="secondary" onClick={add}>Add room</Button>
        </div>
      )}
    </>
  );
}

/** A door, window or staircase type from the component library (FR-EDT-32). */
function TypeField({ label, kind, value, disabled, onChange }: { label: string; kind: 'door' | 'window' | 'stair'; value: string | undefined; disabled: boolean; onChange: (v: string | null) => void }) {
  const options = stylesFor(kind);
  const current = style(value);
  return (
    <SelectField label={label} value={value ?? ''} disabled={disabled} onChange={e => onChange(e.target.value || null)}
      options={[{ value: '', label: 'Not chosen' }, ...(current && current.retired ? [current] : []), ...options].map(o => ('id' in o ? { value: o.id, label: o.name } : o))} />
  );
}

const ROTATIONS: { value: string; label: string }[] = [
  { value: '0', label: 'Facing the front' }, { value: '90', label: 'Facing right' }, { value: '180', label: 'Facing the rear' }, { value: '270', label: 'Facing left' },
];

function ItemPanel({ item: i, exec, names, can, onRemove }: PropertiesProps & { item: Item }) {
  const t = itemType(i.kind);
  const layer = t?.layer ?? 'furniture';
  const ok = can[layer];
  const move = (next: { x?: number; y?: number }) => exec({ type: 'updateItem', itemId: i.id, ...next });
  return (
    <>
      <h2>{names.get(i.id)}</h2>
      <p className="hint">{humanize(layer)}{t && t.h > 0 ? ` · ${feetInches(t.w)} × ${feetInches(t.d)}` : ''}{ok ? '' : ' · view only'}</p>
      <SelectField label="Turn" value={String(i.rotation)} disabled={!ok} options={ROTATIONS}
        onChange={e => exec({ type: 'updateItem', itemId: i.id, rotation: Number(e.target.value) as Rotation })} />
      <div className="grid tight">
        <LengthField label="Centre from left" value={i.x} disabled={!ok} onCommit={x => move({ x })} />
        <LengthField label="Centre from front" value={i.y} disabled={!ok} onCommit={y => move({ y })} />
      </div>
      {ok && <div className="actions"><Button variant="danger" onClick={onRemove}>Remove {t?.name.toLowerCase() ?? 'item'}</Button></div>}
    </>
  );
}

function NotePanel({ note: n, exec, names, can, onRemove }: PropertiesProps & { note: Note }) {
  const [text, setText] = useState<string | null>(null);
  const save = () => {
    const next = text?.trim();
    setText(null);
    if (next && next !== n.text) exec({ type: 'updateNote', noteId: n.id, text: next });
  };
  return (
    <>
      <h2>{names.get(n.id)}</h2>
      <TextField label="Text" value={text ?? n.text} maxLength={200} disabled={!can.annotations} onChange={e => setText(e.target.value)} onBlur={save}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setText(null); }} />
      <p className="hint">At {feetInches(n.x)} from the left, {feetInches(n.y)} from the front. Drag the pin to move it.</p>
      {can.annotations && <div className="actions"><Button variant="danger" onClick={onRemove}>Remove note</Button></div>}
    </>
  );
}

function GroupPanel({ group, names, onRemove, onSelect }: PropertiesProps) {
  const list = [...group].map(id => names.get(id) ?? id);
  return (
    <>
      <h2>{group.size} selected</h2>
      <ul className="plain">{list.slice(0, 12).map((n, k) => <li key={k}>{n}</li>)}{list.length > 12 && <li>and {list.length - 12} more</li>}</ul>
      <p className="hint">Drag any of them on the plan, or use the arrow keys, to move them together. Doors and windows move with their rooms.</p>
      <div className="actions">
        <Button variant="danger" onClick={onRemove}>Remove all</Button>
        <Button variant="secondary" onClick={() => onSelect(null)}>Clear selection</Button>
      </div>
    </>
  );
}
