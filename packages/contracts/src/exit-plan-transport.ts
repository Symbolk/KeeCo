/**
 * Cloud-exit plan transport DTO (edge-cloud EC-05/S14, interfaces.md §9.5).
 *
 * Mirrors A03's planner output (`sync/exit-plan.ts`) field-for-field: the
 * route never invents plan facts, it only serializes the plan the
 * CloudExitService built from its facts ports. The plan is descriptive —
 * nothing in it deletes, exports or seals anything; the operator reviews it
 * before any exit step is taken.
 */
import { z } from 'zod';
import { syncResourceKindSchema } from './sync-transport.js';

/** Where a resource's authority currently lives. */
export const exitAuthoritySchema = z.enum(['local', 'cloud', 'shared']);
export type ExitAuthorityDto = z.infer<typeof exitAuthoritySchema>;

/** Who governs an exit (A02 identity exit facts derive this; never callers). */
export const exitGovernanceSchema = z.enum(['none', 'external-authority', 'restricted']);
export type ExitGovernanceDto = z.infer<typeof exitGovernanceSchema>;

/** What the plan says happens to one resource's copy. */
export const exitDispositionSchema = z.enum(['export', 'reference-only', 'not-exported']);
export type ExitDispositionDto = z.infer<typeof exitDispositionSchema>;

/** `null` kind/id marks a tenant-wide blocker (e.g. an unreadable fact). */
export const exitBlockerKindSchema = z.enum([
  'unsynced_writes',
  'handoff_incomplete',
  'handoff_not_started',
  'running_work',
  'running_work_unverified'
]);
export type ExitBlockerKindDto = z.infer<typeof exitBlockerKindSchema>;

export const exitBlockerSchema = z
  .object({
    kind: exitBlockerKindSchema,
    resourceKind: syncResourceKindSchema.nullable(),
    resourceId: z.string().nullable(),
    detail: z.string()
  })
  .strict();
export type ExitBlockerDto = z.infer<typeof exitBlockerSchema>;

export const exitResourcePlanSchema = z
  .object({
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    disposition: exitDispositionSchema,
    requiresHandoff: z.boolean(),
    reason: z.string(),
    sizeBytes: z.number().int().nonnegative().nullable()
  })
  .strict();
export type ExitResourcePlanDto = z.infer<typeof exitResourcePlanSchema>;

export const exitDeletionSchema = z.discriminatedUnion('action', [
  z
    .object({
      resourceKind: syncResourceKindSchema,
      resourceId: z.string(),
      action: z.literal('delete-after-handoff')
    })
    .strict(),
  z
    .object({
      resourceKind: syncResourceKindSchema,
      resourceId: z.string(),
      action: z.literal('retain-server-copy'),
      reason: z.string()
    })
    .strict()
]);
export type ExitDeletionDto = z.infer<typeof exitDeletionSchema>;

/** A pending intent that must settle (or be explicitly discarded) first. */
export const exitUnsyncedWriteSchema = z
  .object({
    requestKey: z.string(),
    resourceId: z.string(),
    operation: z.enum(['upsert', 'delete'])
  })
  .strict();
export type ExitUnsyncedWriteDto = z.infer<typeof exitUnsyncedWriteSchema>;

export const cloudExitPlanSchema = z
  .object({
    /** sha256 over the canonical plan body; same facts ⇒ same plan id. */
    planId: z.string(),
    tenantId: z.string(),
    generatedAt: z.string(),
    /** False while any blocker stands — never silently ready. */
    ready: z.boolean(),
    resources: z.array(exitResourcePlanSchema),
    blockers: z.array(exitBlockerSchema),
    unsynced: z.array(exitUnsyncedWriteSchema),
    deletion: z.array(exitDeletionSchema),
    totals: z
      .object({
        export: z.number().int().nonnegative(),
        referenceOnly: z.number().int().nonnegative(),
        notExported: z.number().int().nonnegative(),
        bytes: z.number().int().nonnegative()
      })
      .strict()
  })
  .strict();
export type CloudExitPlanDto = z.infer<typeof cloudExitPlanSchema>;

export const cloudExitPlanRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    /** Must equal the authenticated caller's tenant. */
    tenantId: z.string().min(1)
  })
  .strict();
export type CloudExitPlanRequestDto = z.infer<typeof cloudExitPlanRequestSchema>;

/**
 * A domain this wave's enumeration does NOT cover (A01 ruling 2026-10-18):
 * the plan lists sessions/artifacts/model-config only. Documents stay out
 * until their key-shape ruling lands — document identity is composite
 * (owner_user_id, document_id) and A04's resourceKeyOf vocabulary is a
 * single string, so folding the two would merge cross-owner claims into a
 * false count; memory stays out until its visibleScopes authority is
 * ruled. The declaration rides the RESPONSE (a composition fact of this
 * transport), never the plan (which stays the service's own digest-stable
 * body) — so a rendered plan is never misread as a complete inventory.
 */
export const exitUncoveredDomainSchema = z
  .object({
    domain: z.enum(['document', 'memory']),
    reason: z.literal('not_enumerated_this_wave')
  })
  .strict();
export type ExitUncoveredDomainDto = z.infer<typeof exitUncoveredDomainSchema>;

/**
 * The document domain's boundary fact (A01 ruling 2026-10-18, the upgrade on
 * the (b) base): the plan does NOT enumerate documents, and this composition
 * fact carries the tenant-level presence COUNT beside the plan — never inside
 * it, so the plan's digest stays over enumerated resources only. `count:
 * null` means no projection was supplied: UNKNOWN, never zero — a deletion
 * plan must never be read as a complete inventory while documents stay
 * unaccounted. Optional on the wire: a server that has not wired the
 * projection omits it and the client treats absence as unknown.
 */
export const exitDocumentBoundarySchema = z
  .object({
    domain: z.literal('document'),
    enumerated: z.literal(false),
    authority: z.literal('cloud'),
    count: z.number().int().nonnegative().nullable(),
    detail: z.string().min(1)
  })
  .strict();
export type ExitDocumentBoundaryDto = z.infer<typeof exitDocumentBoundarySchema>;

export const cloudExitPlanResponseSchema = z
  .object({
    plan: cloudExitPlanSchema,
    uncovered: z.array(exitUncoveredDomainSchema),
    documentBoundary: exitDocumentBoundarySchema.optional()
  })
  .strict();
export type CloudExitPlanResponseDto = z.infer<typeof cloudExitPlanResponseSchema>;
