import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Command, Layout } from '@housevision/design-engine';
import { applyFields } from '../src/entities/ai';
import { emptyForm } from '../src/entities/requirement';
import { useSession } from '../src/shared/api';
import { DesignAssistant } from '../src/widgets/DesignAssistant';
import { RequirementAssist } from '../src/widgets/RequirementAssist';
import { RulesAssistant } from '../src/widgets/RulesAssistant';
import { fakeGateway, tokens } from './fake-gateway';

const STATUS = { available: true, provider: 'offline', usage: { used: 3, limit: 50, period: '2026-12' } };
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const RID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => { useSession.getState().setTokens(tokens(1)); });

describe('parsed requirement values (FR-AI-01, 05)', () => {
  it('fills only the fields given, in the form\'s own units', () => {
    const f = applyFields(emptyForm(), [
      { path: '/rooms/bedrooms', value: 4 }, { path: '/budgetPaise', value: 5_000_000_00 }, { path: '/rooms/extras', value: ['puja'] },
      { path: '/vastu', value: true }, { path: '/unknown', value: 1 },
    ]);
    expect(f).toMatchObject({ bedrooms: '4', budgetRupees: '5000000', extras: ['puja'], vastu: true, bathrooms: emptyForm().bathrooms });
  });

  it('lists values for review and passes on only the ones kept', async () => {
    const { calls } = fakeGateway({
      'GET /v1/ai/status': () => ({ body: STATUS }),
      'POST /v1/ai/projects/p1/requirements/parse': () => ({ body: {
        responseId: RID, aiGenerated: true, missing: ['/builtUpArea'], unrecognized: ['gym'],
        fields: [{ path: '/rooms/bedrooms', value: 3, quote: '3 bedrooms' }, { path: '/budgetPaise', value: 4_500_000_00 }],
      } }),
    });
    const onApply = vi.fn();
    wrap(<RequirementAssist projectId="p1" onApply={onApply} />);
    await userEvent.click(screen.getByText(/describe your house/i));
    await userEvent.type(screen.getByLabelText(/description/i), '3 bedrooms, 45 lakh, gym');
    await userEvent.click(screen.getByRole('button', { name: 'Suggest values' }));
    expect(await screen.findByText(/check each value/i)).toBeInTheDocument();
    expect(screen.getAllByText('AI-generated').length).toBeGreaterThan(0);
    expect(screen.getByText(/not in the description: built-up area/i)).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled(); // nothing reaches the form without the user (FR-AI-05)
    await userEvent.click(screen.getByRole('checkbox', { name: /budget/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Use the checked values' }));
    expect(onApply).toHaveBeenCalledWith([{ path: '/rooms/bedrooms', value: 3, quote: '3 bedrooms' }]);
    expect(calls.find(c => c.method === 'POST')?.body).toEqual({ text: '3 bedrooms, 45 lakh, gym' });
  });

  it('says AI is unavailable and leaves the form usable (FR-AI-24)', async () => {
    fakeGateway({
      'GET /v1/ai/status': () => ({ body: STATUS }),
      'POST /v1/ai/projects/p1/requirements/parse': () => ({ status: 503, body: { type: 'https://housevision.dev/problems/ai-unavailable', title: 'AI unavailable', status: 503 } }),
    });
    wrap(<RequirementAssist projectId="p1" onApply={() => {}} />);
    await userEvent.click(screen.getByText(/describe your house/i));
    await userEvent.type(screen.getByLabelText(/description/i), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Suggest values' }));
    expect(await screen.findByText(/fill the form yourself/i)).toBeInTheDocument();
  });
});

describe('rules assistant (FR-AI-09..11, 29)', () => {
  it('shows the answer with its sources and takes a rating', async () => {
    const { calls } = fakeGateway({
      'GET /v1/ai/status': () => ({ body: STATUS }),
      'POST /v1/ai/ask': () => ({ body: { responseId: RID, known: true, aiGenerated: true, answer: 'Front setback is 5 ft.',
        citations: [{ documentId: 'd', title: 'SAMPLE rules', section: 'Setbacks', quote: 'a front setback of 5 ft' }] } }),
      [`PUT /v1/ai/responses/${RID}/feedback`]: () => ({ status: 204 }),
    });
    wrap(<RulesAssistant />);
    await userEvent.type(screen.getByLabelText('Your question'), 'front setback?');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Front setback is 5 ft.')).toBeInTheDocument();
    expect(screen.getByText('SAMPLE rules')).toBeInTheDocument();
    expect(screen.getByText(/3 of 50/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(calls.some(c => c.method === 'PUT' && c.body.helpful === true)).toBe(true));
    expect(await screen.findByText(/thanks for the feedback/i)).toBeInTheDocument();
  });

  it('is hidden when AI is off', async () => {
    fakeGateway({ 'GET /v1/ai/status': () => ({ body: { ...STATUS, available: false } }) });
    const { container } = wrap(<RulesAssistant />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

const LAYOUT: Layout = { schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, floors: [{ level: 0, openings: [], items: [], notes: [],
  rooms: [{ id: 'k1', type: 'kitchen', x: 0, y: 0, w: 10, d: 8 }] }] } as unknown as Layout;

describe('design assistant (FR-AI-18, 19)', () => {
  const proposal = { baseRevision: 7, summary: 'Enlarge the kitchen to 12 × 8', commands: [{ type: 'resizeRoom', roomId: 'k1', x: 0, y: 0, w: 12, d: 8 }] };

  it('previews a proposal and applies it only on Accept, as one batch', async () => {
    fakeGateway({
      'GET /v1/ai/status': () => ({ body: STATUS }),
      'POST /v1/ai/designs/d1/assistant': () => ({ body: { responseId: RID, aiGenerated: true, reply: 'Here is the change.', proposal } }),
    });
    const exec = vi.fn((_c: Command) => true);
    wrap(<DesignAssistant designId="d1" layout={LAYOUT} revision={7} exec={exec} />);
    await userEvent.type(screen.getByLabelText(/ask the assistant/i), 'make the kitchen 2 ft wider{Enter}');
    expect(await screen.findByText(/Enlarge the kitchen to 12 × 8/)).toBeInTheDocument();
    expect(screen.getByRole('list').textContent).toMatch(/kitchen/i);
    expect(exec).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(exec).toHaveBeenCalledWith({ type: 'batch', label: 'Assistant: Enlarge the kitchen to 12 × 8', commands: proposal.commands });
    expect(screen.getByRole('status').textContent).toMatch(/applied/i);
  });

  it('Reject drops the proposal without changing anything', async () => {
    fakeGateway({
      'GET /v1/ai/status': () => ({ body: STATUS }),
      'POST /v1/ai/designs/d1/assistant': () => ({ body: { responseId: RID, aiGenerated: true, reply: 'Here is the change.', proposal } }),
    });
    const exec = vi.fn(() => true);
    wrap(<DesignAssistant designId="d1" layout={LAYOUT} revision={8} exec={exec} />);
    await userEvent.type(screen.getByLabelText(/ask the assistant/i), 'wider{Enter}');
    expect(await screen.findByText(/design changed after this was proposed/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.queryByText(/Enlarge/)).toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });
});
