import { z } from 'zod';
import { sessionContentReferenceSchema } from '@keeco/contracts';
import { requireDefaultAgentRuntimeHash } from './platform-facilities.js';

const id = z.uuidv7();
/** A sealed predecessor is evidence, never a transferable execution principal. */
const body = z.strictObject({
  version: z.literal('sealed-remote-continuation-v1'),
  checkpointId: id,
  sourceRunId: id,
  sourceSessionId: id,
  sourceGrantId: id,
  sourceDeviceId: id,
  targetDeviceId: id,
  targetScope: z.string().min(1).max(200),
  delegationId: id,
  sealedAt: z.iso.datetime(),
  prompt: z.string().max(8 * 1024 * 1024),
  history: z
    .array(
      z.strictObject({
        role: z.enum(['input', 'agent', 'summary', 'notice']),
        text: z.string(),
        inputId: z.string().nullable(),
        summarySource: z
          .strictObject({
            sessionId: z.string().min(1),
            itemId: z.string().min(1),
            fingerprint: z.string().min(1)
          })
          .optional(),
        attachmentVersionIds: z.array(z.uuidv7()).max(64).optional()
      })
    )
    .max(500),
  contentRefs: z.array(sessionContentReferenceSchema).max(64).optional(),
  receipts: z
    .array(
      z.strictObject({
        callId: z.string(),
        tool: z.string(),
        status: z.enum(['succeeded', 'failed', 'canceled', 'refused']),
        recordedAt: z.iso.datetime(),
        evidence: z.unknown()
      })
    )
    .max(500),
  adoptedInputs: z.array(z.strictObject({ inputId: z.string(), text: z.string() })).max(500),
  // This transfer's execution ceiling, not the source Run's complete binding.
  // Keep the v1 reader bound: existing seals and their digests are immutable.
  capabilities: z.array(z.string().min(1)).max(256),
  maxCalls: z.number().int().positive().max(100000),
  maxAttemptsPerCall: z.number().int().positive().max(100000).nullable(),
  deadlineAt: z.number().int().positive()
});
export type RemoteRunContinuationBody = z.infer<typeof body>;
export type RemoteRunContinuation = RemoteRunContinuationBody & { digest: string };
const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(',')}]`
    : value !== null && typeof value === 'object'
      ? `{${Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
          .join(',')}}`
      : JSON.stringify(value);
export function sealRemoteRunContinuation(value: RemoteRunContinuationBody): RemoteRunContinuation {
  const parsed = body.parse(value);
  const ids = new Set((parsed.contentRefs ?? []).map((ref) => ref.resourceId));
  if (
    ids.size !== (parsed.contentRefs?.length ?? 0) ||
    parsed.history.some((section) => section.attachmentVersionIds?.some((id) => !ids.has(id)))
  )
    throw new Error('run_continuation_attachment_reference_invalid');
  const encoded = canonical(parsed);
  // Snapshot bytes use the original resumable material ledger; the control envelope carries a reference.
  if (new TextEncoder().encode(encoded).length > 32 * 1024 * 1024)
    throw new Error('run_continuation_material_required');
  return { ...parsed, digest: `sha256:${requireDefaultAgentRuntimeHash().sha256Hex(encoded)}` };
}
export function readRemoteRunContinuation(value: unknown): RemoteRunContinuation {
  const parsed = body.extend({ digest: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).parse(value);
  const { digest, ...rest } = parsed;
  const sealed = sealRemoteRunContinuation(rest);
  if (sealed.digest !== digest) throw new Error('run_continuation_digest_mismatch');
  return sealed;
}
export interface SealRemoteRunContinuationInput {
  runId: string;
  sourceGrantId: string;
  tenantId: string;
  userId: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  targetScope: string;
  /** Explicit target grant ceiling; absent grant capabilities must be passed as []. */
  targetCapabilities: string[];
  delegationId: string;
  history: RemoteRunContinuationBody['history'];
  contentRefs?: RemoteRunContinuationBody['contentRefs'];
  deadlineAt: number;
  maxCalls: number;
}

const reference = body
  .omit({
    version: true,
    prompt: true,
    contentRefs: true,
    history: true,
    receipts: true,
    adoptedInputs: true
  })
  .extend({
    version: z.literal('sealed-remote-continuation-ref-v1'),
    digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    snapshotDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  });
export type RemoteRunContinuationRef = z.infer<typeof reference>;
export const readRemoteRunContinuationRef = (value: unknown): RemoteRunContinuationRef =>
  reference.parse(value);
export function remoteRunContinuationReference(
  value: RemoteRunContinuation
): RemoteRunContinuationRef {
  const {
    version: _version,
    prompt: _prompt,
    contentRefs: _contentRefs,
    history: _history,
    receipts: _receipts,
    adoptedInputs: _adopted,
    ...rest
  } = value;
  return reference.parse({
    ...rest,
    version: 'sealed-remote-continuation-ref-v1',
    snapshotDigest: `sha256:${requireDefaultAgentRuntimeHash().sha256Hex(JSON.stringify(value))}`
  });
}

/** Control-envelope label; the actual request is restored only from verified material. */
export const remoteRunContinuationTaskPrompt = (
  value: Pick<RemoteRunContinuationRef, 'checkpointId'>
) => `Continue sealed Run checkpoint ${value.checkpointId}`;
