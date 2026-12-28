import { useId, useState } from 'react';
import { isAiUnavailable, useAiStatus, useAsk, type Answer } from '../entities/ai';
import { describeError } from '../shared/api';
import { Alert, Button, Card } from '../shared/ui';
import { AiFeedback } from './AiFeedback';

/** Questions about building rules, Vastu and materials, answered from the knowledge base with sources (FR-AI-09..11). */
export function RulesAssistant() {
  const id = useId();
  const status = useAiStatus();
  const ask = useAsk();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  if (status.data && !status.data.available) return null;
  const send = async () => {
    try { setAnswer(await ask.mutateAsync(question.trim())); } catch { setAnswer(null); }
  };
  return (
    <Card className="rules-assistant">
      <h2 id={`${id}-h`}>Ask about rules and materials <span className="ai-label">AI</span></h2>
      <form onSubmit={e => { e.preventDefault(); void send(); }} aria-labelledby={`${id}-h`}>
        <div className="command-input">
          <input aria-label="Your question" value={question} maxLength={2000} onChange={e => setQuestion(e.target.value)}
            placeholder="e.g. Where should the kitchen be per Vastu?" />
          <Button type="submit" variant="secondary" busy={ask.isPending} disabled={!question.trim()}>Ask</Button>
        </div>
      </form>
      {ask.isError && <Alert tone={isAiUnavailable(ask.error) ? 'info' : 'error'}>
        {isAiUnavailable(ask.error) ? 'The assistant is unavailable right now. Everything else keeps working.' : describeError(ask.error)}
      </Alert>}
      {answer && (
        <div aria-live="polite">
          <p><span className="ai-label">AI-generated</span> {answer.answer}</p>
          {answer.citations.length > 0 && (
            <>
              <p className="hint">Sources</p>
              <ol className="citations">
                {answer.citations.map((c, i) => (
                  <li key={`${c.documentId}-${i}`}><strong>{c.title}</strong>, {c.section}: <q>{c.quote}</q></li>
                ))}
              </ol>
            </>
          )}
          <AiFeedback responseId={answer.responseId} />
        </div>
      )}
      {status.data && <p className="hint">AI requests this month: {status.data.usage.used} of {status.data.usage.limit}.</p>}
    </Card>
  );
}
