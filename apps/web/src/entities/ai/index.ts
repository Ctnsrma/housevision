import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api';
import type { FormState } from '../requirement';

/** ai-svc (packages/contracts/openapi/ai-svc.yaml, ADR-032). Everything it returns is AI-generated and only a suggestion. */
export interface AiStatus { available: boolean; provider: 'claude' | 'offline'; usage: { used: number; limit: number; period: string } }
export interface ParsedField { path: string; value: unknown; quote?: string }
export interface ParseResult { responseId: string; fields: ParsedField[]; missing: string[]; unrecognized: string[]; aiGenerated: true }
export interface Citation { documentId: string; title: string; section: string; quote: string }
export interface Answer { responseId: string; known: boolean; answer: string; citations: Citation[]; aiGenerated: true }
export interface Proposal { baseRevision: number; summary: string; commands: Record<string, unknown>[] }
export interface AssistantReply { responseId: string; reply: string; proposal: Proposal | null; aiGenerated: true }

/** 503 ai-unavailable: the rest of the app keeps working (FR-AI-24). */
export const isAiUnavailable = (e: unknown) => e instanceof ApiError && (e.status === 503 || e.status === 502 || e.status === 504);

export const useAiStatus = () => useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/v1/ai/status'), staleTime: 30_000, retry: false });

function useAiMutation<V, T>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ['ai', 'status'] }) });
}

export const useParseRequirements = (projectId: string) =>
  useAiMutation((text: string) => api<ParseResult>(`/v1/ai/projects/${projectId}/requirements/parse`, { method: 'POST', body: { text } }));
export const useAsk = () => useAiMutation((question: string) => api<Answer>('/v1/ai/ask', { method: 'POST', body: { question } }));
export const useAssistant = (designId: string) =>
  useAiMutation((message: string) => api<AssistantReply>(`/v1/ai/designs/${designId}/assistant`, { method: 'POST', body: { message } }));
export const useAiFeedback = () => useMutation({
  mutationFn: (v: { responseId: string; helpful: boolean }) =>
    api<void>(`/v1/ai/responses/${v.responseId}/feedback`, { method: 'PUT', body: { helpful: v.helpful } }),
});

/** Requirement document pointers -> form fields and labels, for reviewing parsed values before they reach the form. */
export const FIELD_LABEL: Record<string, string> = {
  '/unit': 'Units', '/plot/width': 'Plot width', '/plot/depth': 'Plot depth', '/builtUpArea': 'Built-up area', '/floors': 'Floors',
  '/budgetPaise': 'Budget', '/budgetIncludesInteriors': 'Budget includes interiors', '/constructionType': 'Construction',
  '/rooms/bedrooms': 'Bedrooms', '/rooms/bathrooms': 'Bathrooms', '/rooms/attachedBathrooms': 'Attached bathrooms',
  '/rooms/kitchens': 'Kitchens', '/rooms/livingDining': 'Living and dining', '/rooms/parkingSlots': 'Parking slots',
  '/rooms/extras': 'Extra rooms', '/style': 'Style', '/vastu': 'Follow Vastu',
};

/** Put the fields the user accepted into the form (nothing is saved: FR-AI-05). Unknown paths are ignored. */
export function applyFields(form: FormState, fields: ParsedField[]): FormState {
  const next = { ...form };
  const str = (v: unknown) => String(v);
  for (const { path, value: v } of fields) {
    switch (path) {
      case '/unit': if (v === 'ft' || v === 'm') next.unit = v; break;
      case '/plot/width': next.plotWidth = str(v); break;
      case '/plot/depth': next.plotDepth = str(v); break;
      case '/builtUpArea': next.builtUpArea = str(v); break;
      case '/floors': next.floors = str(v); break;
      case '/budgetPaise': next.budgetRupees = str(Math.round(Number(v) / 100)); break;
      case '/budgetIncludesInteriors': next.budgetIncludesInteriors = v === true; break;
      case '/constructionType': next.constructionType = v as FormState['constructionType']; break;
      case '/rooms/bedrooms': next.bedrooms = str(v); break;
      case '/rooms/bathrooms': next.bathrooms = str(v); break;
      case '/rooms/attachedBathrooms': next.attachedBathrooms = str(v); break;
      case '/rooms/kitchens': next.kitchens = str(v); break;
      case '/rooms/livingDining': if (v === 'combined' || v === 'separate') next.livingDining = v; break;
      case '/rooms/parkingSlots': next.parkingSlots = str(v); break;
      case '/rooms/extras': if (Array.isArray(v)) next.extras = [...new Set([...next.extras, ...v.map(String)])]; break;
      case '/style': next.style = v as FormState['style']; break;
      case '/vastu': next.vastu = v === true; break;
    }
  }
  return next;
}
