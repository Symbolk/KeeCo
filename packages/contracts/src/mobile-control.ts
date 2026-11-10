import { z } from 'zod';
import { toolApprovalDecisionSchema, runApprovalModeChangeSchema } from './index.js';
const run = { runId: z.string().uuid() };
const session = { sessionId: z.string().uuid() };
const preferences = {
  completion: z.enum(['automatic', 'human']),
  recovery: z.enum(['automatic', 'human']),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
};
export const mobileControlPayloads = {
  'run.approvals': z.strictObject(run),
  'run.approval.decide': toolApprovalDecisionSchema.extend({
    ...run,
    // An execution tool-call reference may originate from the model protocol.
    callId: z.string().min(1).max(512),
    generation: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
  }),
  'run.approval.mode.get': z.strictObject(run),
  'run.approval.mode.set': runApprovalModeChangeSchema.extend(run),
  'decision.list': z.strictObject(session),
  'decision.answer': z.strictObject({
    ...session,
    decisionId: z.string().uuid(),
    digest: z.string().regex(/^[a-f0-9]{64}$/u),
    choice: z.string().min(1).max(32)
  }),
  'decision.preferences.get': z.strictObject(session),
  'decision.preferences.set': z.strictObject({ ...session, ...preferences }),
  'decision.account.preferences.get': z.strictObject({}),
  'decision.account.preferences.set': z.strictObject(preferences)
};
export type MobileControlOperation = keyof typeof mobileControlPayloads;
