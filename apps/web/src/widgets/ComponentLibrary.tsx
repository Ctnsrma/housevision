import { useState } from 'react';
import { itemTypesFor, type Command, type EditLayer, type Floor, type ItemLayer, type Layout } from '@housevision/design-engine';
import { newItem, placeFor } from '../features/edit-design/tools';
import { feetInches } from '../features/edit-design/geometry';

const TABS: { layer: ItemLayer; label: string }[] = [
  { layer: 'furniture', label: 'Furniture' }, { layer: 'electrical', label: 'Electrical' }, { layer: 'plumbing', label: 'Plumbing' },
];

/**
 * The library (FR-EDT-31, 36): pick an item and it is placed in the middle of the selected room (or of the floor),
 * selected, ready to drag, nudge with the arrow keys or turn with R. The usual items for that room come first.
 */
export function ComponentLibrary({ layout, floor, selected, can, exec, onSelect }: {
  layout: Layout; floor: Floor; selected: string | null; can: Readonly<Record<EditLayer, boolean>>;
  exec: (c: Command) => boolean; onSelect: (id: string | null) => void;
}) {
  const tabs = TABS.filter(t => can[t.layer]);
  const [picked, setPicked] = useState<ItemLayer>();
  const tab = tabs.find(t => t.layer === picked) ?? tabs[0];
  const room = floor.rooms.find(r => r.id === selected);
  // An item that is selected keeps the room the user was working in as the place for the next one.
  const host = room ?? floor.rooms.find(r => floor.items?.some(i => i.id === selected && i.x > r.x && i.x < r.x + r.w && i.y > r.y && i.y < r.y + r.d));
  if (!tab) return <><h2>Library</h2><p className="hint">The furniture, electrical and plumbing layers are locked or hidden.</p></>;
  const place = (kind: string) => {
    const item = newItem(kind, placeFor(layout, floor, host?.id ?? null));
    if (exec({ type: 'addItem', floor: floor.level, item })) onSelect(item.id);
  };
  return (
    <>
      <h2>Library</h2>
      <div role="tablist" aria-label="Library" className="tabs small">
        {tabs.map(t => (
          <button key={t.layer} role="tab" aria-selected={t.layer === tab.layer} className={t.layer === tab.layer ? 'active' : ''} onClick={() => setPicked(t.layer)}>{t.label}</button>
        ))}
      </div>
      <p className="hint">{host ? 'Places in the middle of the selected room.' : 'Select a room first to place things in it.'}</p>
      <ul className="library" role="tabpanel" aria-label={tab.label}>
        {itemTypesFor(tab.layer, host?.type).map(t => (
          <li key={t.id}>
            <button type="button" className="library-item" onClick={() => place(t.id)} aria-label={`Place ${t.name.toLowerCase()}`}>
              <span className={`swatch ${t.layer}`} style={{ background: t.color }} aria-hidden="true" />
              <span>{t.name}</span>
              {t.h > 0 && <span className="hint">{feetInches(t.w)} × {feetInches(t.d)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
