import { useId, useRef, useState } from 'react';
import type { Command, Floor, Layout } from '@housevision/design-engine';
import { runLine } from '../features/edit-design/command-line';
import type { EditSession } from '../features/edit-design/session';
import { Button } from '../shared/ui';

interface Line { id: number; input: string; output: string; tone: 'ok' | 'info' | 'error' }

/**
 * Typed commands (FR-EDT-20), such as MOVE Bedroom 2 3 0 or DIM Kitchen 10 12. Each runs through the same checks as a
 * mouse edit. Up and Down recall earlier lines.
 */
export function CommandLine({ layout, floor, names, exec, session, onSelect }: {
  layout: Layout; floor: Floor; names: ReadonlyMap<string, string>;
  exec: (c: Command) => boolean; session: EditSession; onSelect: (id: string | null) => void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [log, setLog] = useState<Line[]>([]);
  const recall = useRef<number | null>(null);
  const seq = useRef(0);
  const add = (input: string, output: string, tone: Line['tone']) => setLog(l => [...l.slice(-19), { id: ++seq.current, input, output, tone }]);

  const run = () => {
    const input = text.trim();
    if (!input) return;
    setText('');
    recall.current = null;
    const r = runLine(input, layout, floor, names);
    switch (r.kind) {
      case 'undo': session.undo(); add(input, 'Undone.', 'ok'); return;
      case 'redo': session.redo(); add(input, 'Redone.', 'ok'); return;
      case 'info': add(input, r.message, 'info'); return;
      case 'error': add(input, r.message, 'error'); return;
      case 'command':
        if (exec(r.command)) { add(input, r.message, 'ok'); if (r.select) onSelect(r.select); }
        else add(input, session.getState().notice ?? 'Not done: see the message above the plan.', 'error');
    }
  };
  const history = log.map(l => l.input);
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); run(); return; }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (!history.length) return;
    e.preventDefault();
    const cur = recall.current ?? history.length;
    const next = Math.max(0, Math.min(history.length, cur + (e.key === 'ArrowUp' ? -1 : 1)));
    recall.current = next;
    setText(next === history.length ? '' : history[next]);
  };

  return (
    <div className="command-line">
      <label htmlFor={id}>Command</label>
      <div className="command-input">
        <input id={id} value={text} onChange={e => setText(e.target.value)} onKeyDown={onKey} autoComplete="off" spellCheck={false}
          placeholder="Type HELP for the list, e.g. MOVE Kitchen 2 0" aria-describedby={`${id}-log`} />
        <Button variant="secondary" onClick={run} disabled={!text.trim()}>Run</Button>
      </div>
      <ol id={`${id}-log`} className="command-log" role="log" aria-live="polite" aria-label="Command results">
        {log.map(l => (
          <li key={l.id} className={l.tone}><code>{l.input}</code> <span>{l.output}</span></li>
        ))}
      </ol>
    </div>
  );
}
