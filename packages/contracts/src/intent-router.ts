import { z } from 'zod';

export const intentSuggestionSchema = z.strictObject({
  kind: z.enum(['new_session', 'new_project', 'open_project', 'open_session']),
  query: z.string().trim().max(120).default(''),
  summary: z.string().trim().max(2000).default(''),
  projectName: z.string().trim().max(120).default(''),
  description: z.string().trim().max(2000).default(''),
  targetId: z.string().min(1).max(200).optional(),
  projectId: z.string().min(1).max(200).optional(),
  outsideProject: z.boolean().default(false)
});
export type IntentSuggestionInput = z.infer<typeof intentSuggestionSchema>;
export const intentResolveSchema = z.strictObject({
  candidate: z.number().int().min(0).max(9),
  summary: z.string().trim().max(2000),
  name: z.string().trim().max(120).optional(),
  description: z.string().trim().max(2000).optional()
});
export type IntentResolveInput = z.infer<typeof intentResolveSchema>;
export interface IntentCandidate {
  kind: IntentSuggestionInput['kind'];
  title: string;
  id?: string;
  projectId?: string;
  shared: boolean;
}
export interface IntentDestination {
  kind: 'project' | 'session' | 'session_draft';
  id?: string;
  projectId?: string;
  summary: string;
}
export interface IntentSuggestionView {
  id: string;
  sourceSessionId: string;
  kind: IntentSuggestionInput['kind'];
  summary: string;
  name: string;
  description: string;
  candidates: IntentCandidate[];
  expiresAt: string;
  status: 'suggested' | 'chosen' | 'resolved';
  destination?: IntentDestination;
  selection?: IntentResolveInput;
}
