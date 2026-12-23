import type { Command, Layout } from '@housevision/design-engine';
import type { FinishSuggestion, Suggestions } from '@housevision/estimation';
import { asOne } from '../features/edit-design/geometry';
import type { EditSession } from '../features/edit-design/session';
import { Button, Card } from '../shared/ui';
import { humanize, lakh } from '../shared/lib/format';

const UNIT: Record<string, string> = { m2: 'm²', m3: 'm³', sqft: 'sq ft', nos: 'each', kg: 'kg', bag: 'bag' };
const stars = (n?: number) => (n ? `${n} of 5` : '—');

/** The commands that put a suggested finish on the surfaces it is for, as one undo step (FR-EST-23). */
export function applyCommand(s: FinishSuggestion, item: string, layout: Layout, wetRooms: string[]): Command | null {
  if (s.surface !== 'floor') return { type: 'setFinish', surface: s.surface, material: item };
  const rooms = layout.floors.flatMap(f => f.rooms).filter(r => (s.scope === 'wet' ? wetRooms.includes(r.type) : !wetRooms.includes(r.type)));
  const cmds: Command[] = rooms.filter(r => r.floorFinish !== item).map(r => ({ type: 'setFinish', surface: 'floor', roomId: r.id, material: item }));
  return cmds.length ? asOne(cmds, 'Apply suggested material') : null;
}

function inUse(s: FinishSuggestion, item: string, layout: Layout, wetRooms: string[]) {
  if (s.surface !== 'floor') return layout.finishes?.[s.surface] === item;
  const rooms = layout.floors.flatMap(f => f.rooms).filter(r => (s.scope === 'wet' ? wetRooms.includes(r.type) : !wetRooms.includes(r.type)));
  return rooms.length > 0 && rooms.every(r => r.floorFinish === item);
}

/** Three tiers per surface side by side, with reasons (FR-EST-19..22). Applying one is an ordinary, undoable edit. */
export function MaterialSuggestions({ suggestions, layout, wetRooms, session, canApply }: {
  suggestions: Suggestions; layout: Layout; wetRooms: string[]; session: EditSession; canApply: boolean;
}) {
  return (
    <Card className="suggestions">
      <h2>Suggested materials</h2>
      {suggestions.finishes.map(s => (
        <div key={`${s.surface}-${s.scope}`} className="table-wrap">
          <table>
            <caption>{s.title}</caption>
            <thead><tr><th scope="col">Material</th><th scope="col">Price</th><th scope="col">Durability</th><th scope="col">Heat comfort</th><th scope="col">Speed to build</th><th scope="col">Why</th><th scope="col"><span className="visually-hidden">Action</span></th></tr></thead>
            <tbody>
              {s.options.map(o => {
                const using = inUse(s, o.item, layout, wetRooms), cmd = applyCommand(s, o.item, layout, wetRooms);
                return (
                  <tr key={o.item} className={o.recommended ? 'recommended' : ''}>
                    <th scope="row">{o.name}<br /><span className="hint">{humanize(o.tier)}{o.recommended ? ', suggested' : ''}</span></th>
                    <td>{lakh(o.price.likely)} / {UNIT[o.unit] ?? o.unit}</td>
                    <td>{stars(o.durability)}</td><td>{stars(o.thermal)}</td><td>{stars(o.speed)}</td>
                    <td>{o.reasons.join(' ')}</td>
                    <td>{using ? <span className="badge badge-ok">In use</span>
                      : canApply && cmd && <Button variant="secondary" aria-label={`Use ${o.name} for ${s.title.toLowerCase()}`} onClick={() => session.execute(cmd)}>Use</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      {suggestions.site.length > 0 && (
        <>
          <h3>For this site</h3>
          <ul>{suggestions.site.map(a => <li key={a.item}><strong>{a.name}:</strong> {a.reason}</li>)}</ul>
        </>
      )}
      <p className="hint">{suggestions.advisory}</p>
    </Card>
  );
}
