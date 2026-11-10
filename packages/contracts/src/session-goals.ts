import { z } from 'zod';
import { sessionSubmissionRequestSchema } from './session-inputs.js';

/** User selections, not an authorization snapshot. Every wake re-runs admission. */
export const sessionGoalExecutionSchema = z.strictObject({
  modelId: sessionSubmissionRequestSchema.shape.modelId,
  agentId: sessionSubmissionRequestSchema.shape.agentId,
  plugins: sessionSubmissionRequestSchema.shape.plugins,
  connectors: sessionSubmissionRequestSchema.shape.connectors,
  skills: sessionSubmissionRequestSchema.shape.skills,
  knowledgeBaseIds: sessionSubmissionRequestSchema.shape.knowledgeBaseIds,
  resourceReferences: sessionSubmissionRequestSchema.shape.resourceReferences,
  attachmentVersionIds: sessionSubmissionRequestSchema.shape.attachmentVersionIds,
  runtimeMode: sessionSubmissionRequestSchema.shape.runtimeMode,
  executionOptions: sessionSubmissionRequestSchema.shape.executionOptions
});
export type SessionGoalExecution = z.infer<typeof sessionGoalExecutionSchema>;

export const sessionGoalSourceSchema = z.strictObject({
  inputId: z.string().min(1).max(200),
  inputSeq: z.number().int().positive()
});
export type SessionGoalSource = z.infer<typeof sessionGoalSourceSchema>;

export const sessionGoalOptionsSchema = z
  .strictObject({
    quota: z.strictObject({
      maxWakes: z.number().int().min(1).max(1000),
      maxElapsedMs: z.number().int().min(60_000).max(2_592_000_000).optional(),
      maxTokens: z.number().int().min(1).max(1_000_000_000).optional()
    }),
    continuationPolicy: z
      .strictObject({
        intervalMs: z.number().int().min(1000).max(86_400_000),
        maxWakes: z.number().int().min(1).max(1000).optional()
      })
      .optional()
  })
  .refine(
    (value) =>
      value.continuationPolicy?.maxWakes === undefined ||
      value.continuationPolicy.maxWakes <= value.quota.maxWakes,
    '计划次数不得超过续行上限'
  );
export type SessionGoalOptions = z.infer<typeof sessionGoalOptionsSchema>;

export const sessionGoalAttentionSchema = z.strictObject({
  kind: z.enum(['admission_refused', 'execution_failed', 'blocked']),
  reason: z.enum([
    'model_unavailable',
    'project_unavailable',
    'resources_unavailable',
    'capability_unavailable',
    'authorization_required',
    'execution_unavailable'
  ]),
  occurredAt: z.iso.datetime()
});
export type SessionGoalAttention = z.infer<typeof sessionGoalAttentionSchema>;

/** A model's assertion of whole-objective completion, with ledger references. */
export const sessionGoalCompletionReportSchema = z.strictObject({
  objective: z.string().trim().min(1).max(20_000),
  summary: z.string().trim().min(1).max(8000),
  criteria: z
    .array(
      z.strictObject({
        requirement: z.string().trim().min(1).max(2000),
        purpose: z.enum(['verification', 'observation']).optional(),
        callIds: z.array(z.string().min(1).max(200)).min(1).max(20)
      })
    )
    .min(1)
    .max(50)
});
export type SessionGoalCompletionReport = z.infer<typeof sessionGoalCompletionReportSchema>;
export interface SessionGoalCompletionEvidence {
  callId: string;
  tool: string;
  resultDigest: string;
  /** Observation alone does not establish success; omitted preserves existing verification receipts. */
  purpose?: 'observation';
}
export type SessionGoalCompletion =
  | {
      kind: 'agent_reported';
      runId: string;
      inputId: string;
      finishCallId: string;
      reportedAt: string;
      objectiveDigest: string;
      report: SessionGoalCompletionReport;
      evidence: SessionGoalCompletionEvidence[];
    }
  | { kind: 'user_confirmed'; confirmedBy: string; reportedAt: string };
