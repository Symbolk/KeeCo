import { z } from 'zod';
import {
  collaborationWorkCommandSchema,
  collaborationWorkCreateSchema,
  collaborationWorkSchema
} from './collaboration-work.js';

/** Experimental KeeCo profile; this is not an A2A, ACP or MCP version. */
export const collaborationProtocolId = 'keeco.collaboration-work' as const;
export const collaborationProtocolVersion = '0.1' as const;
export const collaborationProtocolCapabilities = [
  'human-participation',
  'work-lifecycle',
  'work-handoff',
  'independent-review',
  'completed-run-evidence',
  'command-receipts',
  'optimistic-concurrency',
  'work-pagination'
] as const;
const id = z
  .string()
  .min(1)
  .max(160)
  .refine((value) => value === value.trim());
const label = z.string().min(1).max(120);
export const collaborationProtocolOfferSchema = z.strictObject({
  versions: z.array(label).min(1).max(8),
  requiredCapabilities: z.array(label).max(32).default([])
});
const base = {
  protocol: z.literal(collaborationProtocolId),
  requestId: id,
  offer: collaborationProtocolOfferSchema,
  collaborationId: id
};
export const collaborationProtocolRequestSchema = z.discriminatedUnion('method', [
  z.strictObject({
    ...base,
    method: z.literal('participation.accept'),
    params: z.strictObject({})
  }),
  z.strictObject({
    ...base,
    method: z.literal('work.create'),
    params: collaborationWorkCreateSchema
  }),
  z.strictObject({
    ...base,
    method: z.literal('work.command'),
    params: z.strictObject({ workId: id, command: collaborationWorkCommandSchema })
  }),
  z.strictObject({
    ...base,
    method: z.literal('work.list'),
    params: z.strictObject({
      afterId: id.nullable().default(null),
      limit: z.number().int().min(1).max(100).default(50)
    })
  })
]);
export const collaborationProtocolErrorCodeSchema = z.enum([
  'authentication_required',
  'protocol_invalid',
  'protocol_version_unsupported',
  'protocol_capability_unsupported',
  'work_invalid',
  'work_forbidden',
  'work_not_found',
  'work_conflict',
  'work_dependency_pending',
  'work_evidence_invalid',
  'work_unavailable'
]);
const responseBase = {
  protocol: z.literal(collaborationProtocolId),
  requestId: id.nullable(),
  version: z.literal(collaborationProtocolVersion).nullable()
};
export const collaborationProtocolResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ...responseBase,
    ok: z.literal(true),
    version: z.literal(collaborationProtocolVersion),
    requestId: id,
    result: z.discriminatedUnion('method', [
      z.strictObject({
        method: z.literal('participation.accept'),
        participantId: id,
        status: z.literal('active')
      }),
      z.strictObject({
        method: z.literal('work.create'),
        duplicate: z.boolean(),
        work: collaborationWorkSchema
      }),
      z.strictObject({
        method: z.literal('work.command'),
        duplicate: z.boolean(),
        work: collaborationWorkSchema
      }),
      z.strictObject({
        method: z.literal('work.list'),
        items: z.array(collaborationWorkSchema).max(100),
        nextCursor: id.nullable()
      })
    ])
  }),
  z.strictObject({
    ...responseBase,
    ok: z.literal(false),
    error: z.strictObject({ code: collaborationProtocolErrorCodeSchema })
  })
]);
export const collaborationProtocolDescriptorSchema = z.strictObject({
  protocol: z.literal(collaborationProtocolId),
  stability: z.literal('experimental'),
  versions: z.array(z.literal(collaborationProtocolVersion)),
  capabilities: z.array(z.enum(collaborationProtocolCapabilities)),
  authentication: z.literal('session-human'),
  authority: z.literal('keeco-collaboration-work'),
  recovery: z.literal('retry-identical-command-with-original-requestKey')
});
export function collaborationProtocolDescriptor(): z.infer<
  typeof collaborationProtocolDescriptorSchema
> {
  return {
    protocol: collaborationProtocolId,
    stability: 'experimental',
    versions: [collaborationProtocolVersion],
    capabilities: [...collaborationProtocolCapabilities],
    authentication: 'session-human',
    authority: 'keeco-collaboration-work',
    recovery: 'retry-identical-command-with-original-requestKey'
  };
}
export type CollaborationProtocolRequest = z.infer<typeof collaborationProtocolRequestSchema>;
export type CollaborationProtocolResponse = z.infer<typeof collaborationProtocolResponseSchema>;
export type CollaborationProtocolErrorCode = z.infer<typeof collaborationProtocolErrorCodeSchema>;
