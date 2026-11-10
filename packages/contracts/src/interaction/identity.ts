import { z } from 'zod';

/**
 * Interaction identity foundation — plugin-system design §3.1/§7.1 (WP02).
 *
 * KeeCo entity IDs (accounts, runs, resources, activations, operations,
 * observations) are canonical lowercase UUID v7 values issued by the backend
 * or a trusted host through `@keeco/ids.newEntityId()`. This package is
 * browser-safe and deliberately carries no UUID generator: schemas only
 * recognise owner-issued IDs so clients can never mint authority.
 *
 * External protocol identifiers — tabId, window handle, AX token, MCP request
 * id, frameRef, provider locator — are provider-private opaque references.
 * They never become entity IDs, never own rows, and never authorise anything
 * by themselves; the backend maps them to generation/revision-bound targets.
 */

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Owner-issued canonical lowercase UUID v7 entity id. */
export const entityIdSchema = z.string().regex(UUID_V7, 'canonical lowercase UUID v7 entity id');
export type EntityId = z.infer<typeof entityIdSchema>;

/** Provider-private opaque reference (tab handle, AX token, frameRef…). */
export const externalTokenSchema = z.string().min(1).max(256);
export type ExternalToken = z.infer<typeof externalTokenSchema>;

/** Monotonic control ordinal (generation/fence/revision) — not an entity id. */
export const revisionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export type Revision = z.infer<typeof revisionSchema>;

/**
 * Registered provider alias (`playwright`, `cua`, `playwright-mcp`). It names
 * a trusted manifest entry, never an entity primary key, and never an
 * executable path or arbitrary endpoint.
 */
export const providerAliasSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export type ProviderAlias = z.infer<typeof providerAliasSchema>;

/**
 * Resolved provider/driver version. Pinned by the installation binding;
 * `latest` and floating ranges are structurally impossible.
 */
export const providerVersionSchema = z
  .string()
  .regex(
    /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]{1,64})?(?:\+[0-9A-Za-z.-]{1,64})?$/
  );
export type ProviderVersion = z.infer<typeof providerVersionSchema>;

/** SHA-256 hex digest reference (args digests, artifact digests). */
export const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);
export type Sha256Hex = z.infer<typeof sha256HexSchema>;

/** The two capability families; form-factor independent (§3.1). */
export const interactionKindSchema = z.enum(['browser', 'computer']);
export type InteractionKind = z.infer<typeof interactionKindSchema>;

/** Who controls a resource right now; distinct from connection state (§9.1). */
export const controlModeSchema = z.enum(['agent', 'human', 'paused']);
export type ControlMode = z.infer<typeof controlModeSchema>;

/**
 * Resource binding — design §8. Ties an action to one live activation of one
 * resource on one node under a resolved provider version. All fields are
 * server-injected; models and clients never author these values.
 */
export const resourceBindingSchema = z.strictObject({
  resourceId: entityIdSchema,
  activationId: entityIdSchema,
  /** Activation generation — bumped on rebind; stale generations are rejected. */
  generation: revisionSchema,
  nodeId: entityIdSchema,
  providerId: providerAliasSchema,
  providerVersion: providerVersionSchema
});
export type ResourceBinding = z.infer<typeof resourceBindingSchema>;
