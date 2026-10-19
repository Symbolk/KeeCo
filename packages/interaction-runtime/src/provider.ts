import { z } from 'zod';
import {
  entityIdSchema,
  observedTargetSchema,
  providerVersionSchema,
  resourceBindingSchema,
  sha256HexSchema,
  type ActionReceipt,
  type CloseReceipt,
  type InteractionError,
  type Observation,
  type ProviderCapabilities,
  type ResourceBinding,
  type SemanticAction,
  type WaitRequest
} from '@keeco/interaction-contracts';
import type { WaitResult } from './ports.js';

/**
 * Provider port — plugin-system design §8 (WP02).
 *
 * A provider maps standard observations/actions onto one concrete driver
 * (Playwright SDK, Playwright MCP, Cua Driver, an Appium test lab…). It never
 * validates authority: every call arrives inside a trusted execution envelope
 * built by the control plane, and every result flows back as standard
 * receipts. Providers that cannot serve a request return
 * `capability_unavailable` — silent approximations (falling back to a shell,
 * skipping a step) are contract violations.
 */

/**
 * Trusted resource specification — server-built, node-verified. The provider
 * resolves the registered alias and pinned version; models and clients can
 * never supply executable paths, arbitrary CDP endpoints or `latest`.
 */
export const trustedResourceSpecSchema = z.strictObject({
  resourceId: entityIdSchema,
  kind: z.enum(['browser', 'computer']),
  providerId: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  /** Resolved by the installation binding before dispatch. */
  providerVersion: providerVersionSchema,
  nodeId: entityIdSchema,
  /** Immutable execution-node provenance for remote providers; aliases are not authority. */
  executionNodeId: entityIdSchema.optional(),
  /** Launch a fresh isolated instance or attach to a host-registered one. */
  launchMode: z.enum(['isolated', 'attach']),
  /** Host-registered attach endpoint reference; never a raw client URL. */
  attachEndpointRef: z.string().max(256).optional(),
  /**
   * WP12 step 1: server-resolved enterprise endpoint URL (live-membership
   * overlay). Filled exclusively by the service from the enterprise registry
   * at open time — models and clients still quote only the ref; an absent
   * field means the config registry resolves the ref as before.
   */
  attachEndpointUrl: z.string().max(2_048).optional(),
  /**
   * Enterprise provenance (AGENTS.md 企业策略跟随具体资源及操作): the registry
   * row's entity id and owning tenant, sealed at open next to the URL. The
   * pair is the authoritative association every later use-boundary recheck
   * quotes — a revoked row (or a re-registered same-ref NEW row, which gets a
   * new id) fails the exact-entity recheck, so an old binding never falls back
   * to a personal/config ref of the same name and never auto-revives. Absent
   * = the ref resolved through the host config registry (personal), which no
   * enterprise check may touch.
   */
  attachEndpointId: z.string().max(128).optional(),
  attachTenantId: z.string().max(128).optional(),
  profileRef: z.string().max(256).optional(),
  downloadStagingRef: z.string().max(256).optional(),
  /**
   * WP08 computer scope: server-resolved application reference (bundle id
   * like `com.apple.calculator`, or an app name) for an isolated native app
   * launch. Absent = desktop scope (whole display). Never a raw executable
   * path, script or shell line — the provider resolves the name through the
   * driver's own launch surface, so models/clients cannot reach arbitrary
   * binaries. Browser resources never set this field.
   */
  appRef: z.string().max(256).optional()
});
export type TrustedResourceSpec = z.infer<typeof trustedResourceSpecSchema>;

/**
 * Trusted execution envelope — design §8. Injected exclusively by the
 * authority after validating account, run, installation binding, target,
 * budget and action. A model or client submitting any of these fields is a
 * protocol violation, not a faster path.
 */
export const trustedExecutionEnvelopeSchema = z.strictObject({
  invocationId: entityIdSchema,
  operationId: entityIdSchema,
  accountId: entityIdSchema,
  runId: entityIdSchema,
  binding: resourceBindingSchema,
  leaseId: entityIdSchema,
  /**
   * Monotonic control fence; stale fences are refused by node and plane.
   * Unlike generation/revision this domain is 0-BASED: a resource is created
   * at fence 0 (migration 0261) and the fence only advances on lifecycle
   * transitions (lease revoke/expire), so a first lease's envelopes and
   * operations legitimately carry 0. Run-9 lesson: reusing the positive
   * revisionSchema here rejected every first-generation remote act with a
   * generic payload error.
   */
  fence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  expected: observedTargetSchema.optional(),
  argsDigest: sha256HexSchema,
  policyRevision: z.string().min(1).max(200),
  deadline: z.iso.datetime(),
  /** Node-verifiable limited-delegation reference; not a bare client claim. */
  grantRef: z.string().min(1).max(256)
});
export type TrustedExecutionEnvelope = z.infer<typeof trustedExecutionEnvelopeSchema>;

/** Observe request: explicit scope and budgets (§8.1 browser.observe). */
export const observeRequestSchema = z.strictObject({
  targetRef: z.string().min(1).max(256).optional(),
  modes: z
    .array(z.enum(['dom', 'ax', 'image']))
    .min(1)
    .max(3),
  textBudgetBytes: z.number().int().min(256).max(32_768).optional(),
  imageLongEdgePx: z.number().int().min(64).max(1_600).optional()
});
export type ObserveRequest = z.infer<typeof observeRequestSchema>;

/**
 * A validated action: parsed by the contracts schema, target-checked against
 * a current observation, and paired with its trusted envelope by the plane.
 */
export interface ValidatedAction {
  action: SemanticAction;
}

/** Provider port implementation contract (WP05/WP08/WP09 provide adapters). */
export interface Provider {
  describe(): Promise<ProviderCapabilities>;
  open(spec: TrustedResourceSpec, signal: AbortSignal): Promise<ResourceBindingOpen>;
  observe(
    binding: import('@keeco/interaction-contracts').ResourceBinding,
    request: ObserveRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<Observation>;
  act(
    validated: ValidatedAction,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<ActionReceipt>;
  close(
    binding: import('@keeco/interaction-contracts').ResourceBinding,
    reason: string
  ): Promise<CloseReceipt>;
}

/** Result of `open`: the live binding handed to subsequent calls. */
export interface ResourceBindingOpen {
  binding: import('@keeco/interaction-contracts').ResourceBinding;
  /** Provider-private handle (process/context reference); never persisted. */
  handleRef: string;
}

/**
 * One collected download (WP09 shared port): delivered files land in the
 * owner-scoped attachment store; a download that has not honestly settled
 * stays pending and is never delivered as an artifact (A13). Driver-neutral
 * so every browser-family provider returns the same shape.
 */
export type DownloadOutcome =
  | {
      outcome: 'delivered';
      attachmentId: string;
      filename: string;
      digest: string;
      byteSize: number;
    }
  | { outcome: 'refused'; error: InteractionError }
  /** Still in flight — kept queued, never delivered as an artifact (A13). */
  | { outcome: 'pending' };

/**
 * Browser-family provider surface (WP09): the Provider port plus the
 * driver-level methods the browser-use service consumes — bounded wait, tab
 * listing, structured read, delivery collection and authorized upload. The
 * port lives here — neutral, not with the Playwright SDK adapter — so a
 * second driver (the stateful Playwright MCP provider) implements the exact
 * same contract suite without depending on the SDK package (design §6:
 * several providers coexist, one owns a resource per activation).
 */
export interface BrowserDriverProvider extends Provider {
  /**
   * Host-registered attach endpoint refs (§10.3). The service pre-validates
   * refs here so an unknown ref refuses as capability_unavailable BEFORE any
   * resource row is provisioned — no quarantined row for a config mistake.
   */
  registeredAttachRefs(): string[];
  /** Live driver sessions (composition tests and shutdown diagnostics). */
  sessionCount(): number;
  wait(
    binding: ResourceBinding,
    request: WaitRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<WaitResult>;
  /**
   * Navigate the main frame. The provider's egress/launch policy decides
   * whether the URL is reachable — a blocked navigation surfaces as the
   * policy's refusal, never a silent no-op.
   */
  navigate(
    binding: ResourceBinding,
    url: string,
    options?: { timeoutMs?: number }
  ): Promise<{ url: string; revision: number }>;
  navigationInfo?(
    binding: ResourceBinding
  ): Promise<{ url: string; title: string; canGoBack: boolean; canGoForward: boolean }>;
  navigateHistory?(binding: ResourceBinding, command: 'back' | 'forward' | 'reload'): Promise<void>;
  tabs(binding: ResourceBinding): Promise<Array<{ targetRef: string; url: string; title: string }>>;
  read(
    binding: ResourceBinding,
    envelope: TrustedExecutionEnvelope,
    budgetChars?: number
  ): Promise<{ text: string; truncated: boolean; revision: number }>;
  collectDeliveries(
    binding: ResourceBinding,
    envelope: TrustedExecutionEnvelope
  ): Promise<DownloadOutcome[]>;
  uploadFromAttachment(
    binding: ResourceBinding,
    envelope: TrustedExecutionEnvelope,
    input: { attachmentId: string; targetRef: string; observationRevision: number }
  ): Promise<void | InteractionError>;
  diagnostics(binding: ResourceBinding): Promise<{ console: unknown[]; network: unknown[] }>;
  /** Record the authoritative activation after provision (restart detection). */
  noteBinding(resourceId: string, binding: { activationId: string; generation: number }): void;
  /**
   * Live surface revision for the resource, or null with no live session —
   * the human control channel's currentTransformRevision and the view-facts
   * liveness probe.
   */
  surfaceRevision(resourceId: string): number | null;
}

/**
 * Provider registry contract — several providers may coexist, but exactly one
 * provider owns a resource for its whole activation (§6). Switching provider
 * mid-flight requires a new activation and a fresh observation.
 */
export interface ProviderRegistry {
  register(providerId: string, provider: Provider): void;
  resolve(providerId: string): Provider | undefined;
  list(): string[];
}
