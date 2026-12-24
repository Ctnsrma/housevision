import type { Layout } from '@housevision/design-engine';
import { openingLine } from '../entities/design';
import { elementCentre } from '../entities/collab';
import type { Member } from '../entities/project';
import { personColour } from '../features/live/useLive';
import type { LiveStatus, Viewer } from '../features/live/client';

const ROLE: Record<string, string> = { owner: 'Owner', architect: 'Architect', designer: 'Designer', technician: 'Technician', viewer: 'Viewer' };

/** Who is looking at this design now (FR-COL-15), and whether changes are arriving live. */
export function LivePresence({ status, reason, viewers, members, me }: {
  status: LiveStatus; reason?: string; viewers: Viewer[]; members: Member[]; me: string | undefined;
}) {
  const name = (id: string) => (id === me ? 'You' : members.find(m => m.userId === id)?.displayName ?? 'A member');
  // One entry per person, however many tabs they have open.
  const people = [...new Map(viewers.map(v => [v.userId, v])).values()].sort((a, b) => Number(b.userId === me) - Number(a.userId === me));
  const others = people.filter(v => v.userId !== me).length;
  return (
    <div className={`live-bar live-${status}`} role="status" aria-live="polite">
      <span className="live-state">
        {status === 'live' ? 'Live' : status === 'connecting' ? 'Reconnecting…' : 'Not live'}
      </span>
      {status === 'live' && (
        <ul className="live-people" aria-label="Viewing now">
          {people.map(v => (
            <li key={v.userId} style={{ borderColor: personColour(v.userId) }} title={ROLE[v.role]}>
              <span className="dot" style={{ background: personColour(v.userId) }} aria-hidden="true" />
              {name(v.userId)}{v.userId !== me && <span className="hint"> ({ROLE[v.role]})</span>}
            </li>
          ))}
        </ul>
      )}
      <span className="hint">
        {status === 'live' && (others ? 'Changes by others appear as they are saved.' : 'No one else is here.')}
        {status === 'connecting' && 'Your edits are kept and saved when the connection is back.'}
        {status === 'offline' && (reason ? `Changes by others show when you reload (${reason}).` : 'Changes by others show when you reload.')}
      </span>
    </div>
  );
}

/** Other people's selections on the plan: an outline in their colour and their name (FR-COL-16). */
export function RemoteSelections({ layout, level, viewers, me, members, Y }: {
  layout: Layout; level: number; viewers: Viewer[]; me: string | undefined; members: Member[]; Y: (y: number) => number;
}) {
  const floor = layout.floors.find(f => f.level === level);
  if (!floor) return null;
  const marks = viewers.filter(v => v.userId !== me && v.selection && (v.floor === undefined || v.floor === level));
  return (
    <g className="remote-selections" aria-hidden="true">
      {[...new Map(marks.map(v => [`${v.userId} ${v.selection}`, v])).values()].map(v => {
        const colour = personColour(v.userId), label = members.find(m => m.userId === v.userId)?.displayName ?? 'A member';
        const room = floor.rooms.find(r => r.id === v.selection);
        const opening = floor.openings.find(o => o.id === v.selection);
        const host = opening && floor.rooms.find(r => r.id === opening.room);
        const at = elementCentre(floor, v.selection!);
        if (!at) return null;
        const top = room ? { x: room.x, y: Y(room.y + room.d) } : { x: at.x, y: Y(at.y) - 1 };
        return (
          <g key={`${v.userId} ${v.selection}`} style={{ color: colour }}>
            {room && <rect x={room.x} y={Y(room.y + room.d)} width={room.w} height={room.d} className="remote-outline" />}
            {opening && host && (() => { const [x1, y1, x2, y2] = openingLine(opening, host); return <line x1={x1} y1={Y(y1)} x2={x2} y2={Y(y2)} className="remote-outline" />; })()}
            {!room && !opening && <circle cx={at.x} cy={Y(at.y)} r={1.2} className="remote-outline" />}
            <text x={top.x + 0.3} y={top.y - 0.4} className="remote-label" fontSize={1.2}>{label}</text>
          </g>
        );
      })}
    </g>
  );
}
