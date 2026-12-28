import { useState } from 'react';
import { useAiFeedback } from '../entities/ai';
import { Button } from '../shared/ui';

/** FR-AI-29: rate an AI response. */
export function AiFeedback({ responseId }: { responseId: string }) {
  const rate = useAiFeedback();
  const [given, setGiven] = useState<boolean | null>(null);
  if (given !== null) return <p className="hint" role="status">Thanks for the feedback.</p>;
  const send = (helpful: boolean) => rate.mutate({ responseId, helpful }, { onSuccess: () => setGiven(helpful) });
  return (
    <p className="ai-feedback">
      <span className="hint">Was this helpful?</span>{' '}
      <Button variant="link" onClick={() => send(true)} disabled={rate.isPending}>Yes</Button>{' '}
      <Button variant="link" onClick={() => send(false)} disabled={rate.isPending}>No</Button>
    </p>
  );
}
