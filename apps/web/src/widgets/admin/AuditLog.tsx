import { useState } from 'react';
import { useAudit, type Area, type AuditEntry } from '../../entities/admin';
import { describeError } from '../../shared/api';
import { diff } from '../../shared/lib/diff';
import { dateTime } from '../../shared/lib/format';
import { Alert, Button, Card, SelectField, Spinner } from '../../shared/ui';
import { ChangeTable, money } from './common';

const AREA_LABEL: Record<Area, string> = { content: 'Rules and prices', users: 'Accounts', billing: 'Billing' };

/** The permanent log of admin actions with the values before and after (FR-ADM-03). */
export function AuditLog({ areas }: { areas: Area[] }) {
  const [area, setArea] = useState<Area | ''>('');
  const log = useAudit(area || undefined);
  const items = log.data?.pages.flatMap(p => p.items) ?? [];
  return (
    <Card>
      <h2>Audit log</h2>
      <p className="hint">Every admin action, permanently. Entries cannot be changed or deleted.</p>
      {areas.length > 1 && (
        <SelectField label="Show" value={area} onChange={e => setArea(e.target.value as Area | '')}
          options={[{ value: '', label: 'Everything' }, ...areas.map(a => ({ value: a, label: AREA_LABEL[a] }))]} />
      )}
      {log.isPending && <Spinner label="Loading the log" />}
      {log.error && <Alert>{describeError(log.error)}</Alert>}
      {log.data && items.length === 0 && <p className="empty">No admin actions yet.</p>}
      <ol className="audit">{items.map(e => <Entry key={e.id} e={e} />)}</ol>
      {log.hasNextPage && <Button variant="secondary" busy={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>Show older</Button>}
    </Card>
  );
}

export function Entry({ e, compact }: { e: AuditEntry; compact?: boolean }) {
  const who = e.actor.name ?? e.actor.email ?? `user ${e.actor.id.slice(0, 8)}`;
  return (
    <li className="audit-entry">
      <div><strong>{e.summary}</strong></div>
      <div className="hint">{dateTime(e.at)} · by {who}{e.actor.name && e.actor.email ? ` (${e.actor.email})` : ''}</div>
      {e.reason && <div>Reason: {e.reason}</div>}
      {!compact && (e.before || e.after) && (
        <details>
          <summary>What changed</summary>
          <ChangeTable caption={e.target.type === 'user' ? e.target.label ?? e.target.id : e.target.id} changes={diff(e.before, e.after, ['version', 'createdAt'])} format={money} />
        </details>
      )}
    </li>
  );
}
