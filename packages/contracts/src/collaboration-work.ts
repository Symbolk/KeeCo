/**
 * Historical WorkItem wire formats. Product WorkItem support retired on 2026-10-06.
 * Retained for legacy data/behavior compatibility; this is not a Session
 * WorkItem API or evidence of current product support. See
 * docs/runtime/WORK-ITEM-RETIREMENT.md.
 */
import { z } from 'zod';

const id = z.string().trim().min(1).max(160);
const version = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER - 1);
const reason = z.string().trim().min(1).max(4000);
export const collaborationWorkStatusSchema = z.enum([
  'offered',
  'active',
  'submitted',
  'changes_requested',
  'approved',
  'completed',
  'cancelled'
]);
export const collaborationWorkCreateSchema = z.strictObject({
  requestKey: id,
  title: z.string().trim().min(1).max(255),
  objective: z.string().trim().min(1).max(8000),
  acceptanceCriteria: z.string().trim().min(1).max(4000),
  assigneeId: id,
  reviewerId: id,
  dependencyIds: z.array(id).max(8).default([])
});
const commandBase = { requestKey: id, expectedVersion: version };
export const collaborationWorkCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...commandBase, action: z.literal('accept') }),
  z.strictObject({ ...commandBase, action: z.literal('handoff'), assigneeId: id, reason }),
  z.strictObject({ ...commandBase, action: z.literal('replace_reviewer'), reviewerId: id, reason }),
  z.strictObject({
    ...commandBase,
    action: z.literal('submit'),
    summary: reason,
    evidence: z.strictObject({ runId: id, version }).optional()
  }),
  z.strictObject({
    ...commandBase,
    action: z.literal('review'),
    submissionVersion: version,
    decision: z.enum(['approve', 'request_changes']),
    reason
  }),
  z.strictObject({ ...commandBase, action: z.literal('complete') }),
  z.strictObject({ ...commandBase, action: z.literal('cancel'), reason })
]);
export const collaborationWorkSchema = z.strictObject({
  id,
  collaborationId: id,
  tenantId: id,
  workspaceId: id,
  title: z.string(),
  objective: z.string(),
  acceptanceCriteria: z.string(),
  createdBy: id,
  assigneeId: id,
  reviewerId: id,
  dependencyIds: z.array(id),
  assigneeMembershipVersion: version,
  reviewerMembershipVersion: version,
  status: collaborationWorkStatusSchema,
  version,
  submission: z
    .strictObject({
      version,
      submittedBy: id,
      summary: z.string(),
      evidence: z.strictObject({ runId: id, version }).nullable(),
      submittedAt: z.iso.datetime()
    })
    .nullable(),
  review: z
    .strictObject({
      submissionVersion: version,
      reviewedBy: id,
      decision: z.enum(['approve', 'request_changes']),
      reason: z.string(),
      reviewedAt: z.iso.datetime()
    })
    .nullable(),
  completedBy: id.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
});
export type CollaborationWork = z.infer<typeof collaborationWorkSchema>;
export type CollaborationWorkCreate = z.infer<typeof collaborationWorkCreateSchema>;
export type CollaborationWorkCommand = z.infer<typeof collaborationWorkCommandSchema>;
