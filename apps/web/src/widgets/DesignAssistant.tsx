import { useId, useMemo, useState } from 'react';
import { apply, type Command, type Layout } from '@housevision/design-engine';
import { useAiStatus, useAssistant, isAiUnavailable, type AssistantReply } from '../entities/ai';
import { describeDifferences } from '../features/edit-design/compare';
import { describeError } from '../shared/api';
import { Alert, Button } from '../shared/ui';
import { AiFeedback } from './AiFeedback';

/**
 * The design assistant (FR-AI-18, 19, 30). A chat instruction comes back as a proposal; nothing changes until the user
 * accepts it, and accepting runs it through the editor like any other edit, as one undo step.
 */
export function DesignAssistant({ designId, layout, revision, exec }: {
  designId: string; layout: Layout; revision: number; exec: (c: Command) => boolean;
}) {
  const id = useId();
  const status = useAiStatus();
  const ask = useAssistant(designId);
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState<AssistantReply | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const proposal = reply?.proposal ?? null;
  const command = useMemo<Command | null>(() => proposal
    ? { type: 'batch', label: `Assistant: ${proposal.summary}`.slice(0, 120), commands: proposal.commands as Command[] }
    : null, [proposal]);
  // What accepting would change, worked out with the same engine the editor uses.
  const preview = useMemo(() => {
    if (!command) return null;
    try { return { changes: describeDifferences(layout, apply(layout, command).layout), error: null }; }
    catch (e) { return { changes: [], error: e instanceof Error ? e.message : String(e) }; }
  }, [command, layout]);

  if (status.data && !status.data.available) return null;
  const send = async () => {
    const m = message.trim();
    if (!m) return;
    setOutcome(null);
    try { setReply(await ask.mutateAsync(m)); setMessage(''); } catch { setReply(null); }
  };
  const accept = () => {
    if (!command) return;
    if (exec(command)) { setOutcome('Applied. Undo reverses it in one step.'); setReply(null); }
    else setOutcome('Not applied: the editor refused it (see the message above the plan).');
  };

  return (
    <section className="design-assistant" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>Assistant <span className="ai-label">AI</span></h3>
      <div className="command-input">
        <input aria-label="Ask the assistant to change the design" value={message} maxLength={2000}
          placeholder="e.g. make the kitchen 2 ft wider" onChange={e => setMessage(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void send(); } }} />
        <Button variant="secondary" busy={ask.isPending} disabled={!message.trim()} onClick={() => void send()}>Ask</Button>
      </div>
      {ask.isError && <Alert tone={isAiUnavailable(ask.error) ? 'info' : 'error'}>
        {isAiUnavailable(ask.error) ? 'The assistant is unavailable right now. Everything else keeps working.' : describeError(ask.error)}
      </Alert>}
      {outcome && <p role="status" className="hint">{outcome}</p>}
      {reply && (
        <div className="assistant-reply" aria-live="polite">
          <p><span className="ai-label">AI-generated</span> {reply.reply}</p>
          {proposal && preview && (
            <>
              <p><strong>Proposed:</strong> {proposal.summary}</p>
              {preview.error
                ? <Alert tone="warning">This proposal no longer fits the plan: {preview.error}</Alert>
                : <ul className="proposal-changes">{preview.changes.map(c => <li key={c.id + c.change}>{c.text}</li>)}</ul>}
              {revision !== proposal.baseRevision && <p className="hint">The design changed after this was proposed; check the list above.</p>}
              <div className="actions">
                <Button onClick={accept} disabled={!!preview.error}>Accept</Button>
                <Button variant="secondary" onClick={() => setReply(null)}>Reject</Button>
              </div>
            </>
          )}
          <AiFeedback responseId={reply.responseId} />
        </div>
      )}
    </section>
  );
}
