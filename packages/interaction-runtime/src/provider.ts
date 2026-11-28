import type {
  BrowserPageTab,
  HumanDragAction,
  BrowserViewport,
  ActionReceipt,
  CloseReceipt,
  InteractionError,
  Observation,
  ProviderCapabilities,
  ResourceBinding,
  SemanticAction,
  WaitRequest
} from '@keeco/interaction-contracts';
import type { WaitResult } from './ports.js';
import type {
  ObserveRequest,
  TrustedResourceSpec,
  TrustedExecutionEnvelope
} from '@keeco/contracts/interaction-provider';
export {
  observeRequestSchema,
  trustedResourceSpecSchema,
  trustedExecutionEnvelopeSchema,
  type ObserveRequest,
  type TrustedResourceSpec,
  type TrustedExecutionEnvelope
} from '@keeco/contracts/interaction-provider';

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
  /** ResourceManager supplies the activation it already owns. Legacy providers may ignore it. */
  open(
    spec: TrustedResourceSpec,
    signal: AbortSignal,
    binding?: ResourceBinding
  ): Promise<ResourceBindingOpen>;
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
    options?: { timeoutMs?: number; waitUntil?: 'commit' }
  ): Promise<{ url: string; revision: number }>;
  humanDrag?(
    action: HumanDragAction,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<ActionReceipt>;
  cancelHumanDrag?(resourceId: string): Promise<void>;
  resizeViewport?(binding: ResourceBinding, viewport: BrowserViewport): Promise<void>;
  navigationInfo?(binding: ResourceBinding): Promise<{
    url: string;
    title: string;
    canGoBack: boolean;
    canGoForward: boolean;
    tabs?: BrowserPageTab[];
  }>;
  navigateHistory?(binding: ResourceBinding, command: 'back' | 'forward' | 'reload'): Promise<void>;
  tabs(binding: ResourceBinding): Promise<BrowserPageTab[]>;
  read(
    binding: ResourceBinding,
    envelope: TrustedExecutionEnvelope,
    budgetChars?: number
  ): Promise<{
    text: string;
    truncated: boolean;
    revision: number;
    /** Page metadata; optional for older remote providers. */
    title?: string;
    url?: string;
  }>;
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
  transformRevision?(resourceId: string): number | null;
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
