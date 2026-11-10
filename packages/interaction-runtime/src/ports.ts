import type {
  ActionReceipt,
  CloseReceipt,
  EffectiveCapabilities,
  Observation,
  ProviderCapabilities,
  WaitRequest
} from '@keeco/interaction-contracts';
import type { ObserveRequest, TrustedExecutionEnvelope, ValidatedAction } from './provider.js';

/**
 * The four stable ports — plugin-system design §3.2 (WP02).
 *
 * Client form (desktop/web/mobile/CLI), task authority, execution node and
 * operated surface are four independent dimensions. Nothing below may decide
 * behavior from `isWeb/isDesktop/isMobile`: presentation lives in ClientPort
 * negotiation, authority in the execution plane, capability in providers and
 * nodes. Every port validates protocol version first (unknown major refused)
 * and surfaces contract error codes — never a generic "tool failed".
 */

/** Model tools and human control share one admission path (§3.2 ToolPort). */
export interface ToolPort {
  /** List effectively usable tools for the current scope/grants/model. */
  discover(input: DiscoverInput): Promise<DiscoverResult>;
  observe(
    input: ObserveRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<Observation>;
  act(
    input: ValidatedAction,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<ActionReceipt>;
  /** Bounded wait on an explicit condition; never an unbounded sleep. */
  wait(
    input: WaitRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<WaitResult>;
  release(envelope: TrustedExecutionEnvelope, reason: string): Promise<CloseReceipt>;
}

export interface DiscoverInput {
  runId: string;
  /** Grant-derived selection; presentation facts are not an input here. */
  selection?: import('@keeco/interaction-contracts').CapabilitySelection;
}

export interface DiscoverResult {
  tools: Array<{
    name: string;
    description: string;
    /** Digest of the JSON schema this tool validated arguments against. */
    argsSchemaDigest: string;
  }>;
  effective: EffectiveCapabilities;
}

export interface WaitResult {
  condition: WaitRequest['condition'];
  outcome: 'met' | 'timeout' | 'cancelled';
  observationId?: string;
}

/** Node-side execution: acceptance, dedupe, journal, cancellation, health. */
export interface ExecutionPort {
  /** Persistently accept + dedupe (same key/digest returns the old receipt). */
  accept(command: ExecutionCommand): Promise<AcceptResult>;
  execute(command: ExecutionCommand, signal: AbortSignal): Promise<ActionReceipt>;
  /** Query the journal for outcomes unknown after crash/ACK loss (§9.3). */
  queryReceipt(operationId: string): Promise<ActionReceipt | null>;
  /** High-priority cancel: writes a cancellation tombstone, stops new input. */
  cancel(operationId: string, reason: string): Promise<CancelResult>;
  health(): Promise<NodeHealth>;
  capabilities(): Promise<ProviderCapabilities>;
}

export interface ExecutionCommand {
  operationId: string;
  envelope: TrustedExecutionEnvelope;
  action?: ValidatedAction;
}

export interface AcceptResult {
  status: 'accepted' | 'duplicate';
  /** Present when the identical key+digest already has a settled receipt. */
  existingReceipt?: ActionReceipt;
}

export interface CancelResult {
  operationId: string;
  state: 'cancelled' | 'already_settled' | 'unknown';
  /** In-flight effects that could not be confirmed stopped. */
  inFlightUnknown: boolean;
}

export interface NodeHealth {
  nodeId: string;
  online: boolean;
  lastHeartbeatAt: string;
  /** Bounded queue depth; backpressure is surfaced, never dropped silently. */
  queuedCommands: number;
  fencingActive: boolean;
}

/** Native host abilities, per supported subset (§3.2 HostPort). */
export interface HostPort {
  /** Read-only permission diagnosis; never triggers a system prompt. */
  permissionStatus(): Promise<
    Array<{
      permission: import('@keeco/interaction-contracts').HostPermission;
      state: import('@keeco/interaction-contracts').PermissionState;
    }>
  >;
  /** Guidance for the user to grant permissions — granting is user action. */
  requestPermissionGuidance(
    permission: import('@keeco/interaction-contracts').HostPermission
  ): Promise<PermissionGuidance>;
  /** Enumerate granted application/window targets (bundle identity based). */
  applicationTargets(): Promise<ApplicationTarget[]>;
  /** Frame capture and input injection for the owned surface. */
  capture(targetRef: string): Promise<import('@keeco/interaction-contracts').Observation>;
  input(command: HostInputCommand): Promise<ActionReceipt>;
  /** System file picker → scoped, explicit references (never raw file URIs). */
  pickFiles(scope: FilePickScope): Promise<PickedFile[]>;
  /** Keystore-backed credential proxy; secrets never enter model payloads. */
  credentialStore(command: CredentialCommand): Promise<CredentialResult>;
  lifecycle(event: 'start' | 'drain' | 'stop'): Promise<void>;
}

export interface PermissionGuidance {
  permission: import('@keeco/interaction-contracts').HostPermission;
  steps: string[];
  /** Where the OS actually attributes the permission (helper identity). */
  grantedTo: string;
}

export interface ApplicationTarget {
  targetRef: string;
  appRef: string;
  title: string;
  foreground: boolean;
}

export interface HostInputCommand {
  action: import('@keeco/interaction-contracts').SemanticAction;
  envelope: TrustedExecutionEnvelope;
}

export interface FilePickScope {
  kinds: Array<'file' | 'directory'>;
  mimeTypes?: string[];
  multiple: boolean;
}

export interface PickedFile {
  /** Scoped reference valid for the granted operation only. */
  scopedRef: string;
  displayName: string;
  byteSize: number;
}

export interface CredentialCommand {
  op: 'lookup' | 'store' | 'delete';
  /** Opaque realm key (origin/app); values stay in the keystore. */
  realm: string;
}

export interface CredentialResult {
  present: boolean;
  /** Proxy reference usable in authorised flows; never the secret itself. */
  credentialRef?: string;
}

/** Client-facing state, events, view and control transfer (§3.2 ClientPort). */
export interface ClientPort {
  /** Projected resource/task state for this principal. */
  state(resourceId: string): Promise<ClientState>;
  /** Event tail with opaque cursors — never internal full sequences. */
  events(input: { resourceId: string; cursor?: string; limit?: number }): Promise<ClientEventPage>;
  /** Negotiate a view transport within grants; presentation facts only. */
  view(input: ViewNegotiation): Promise<ViewSession>;
  /** Human takeover: raises fence, pauses agent admission, node confirms. */
  takeover(resourceId: string): Promise<TakeoverResult>;
  /** Hand control back; requires fresh observation before agent resumes. */
  resume(resourceId: string): Promise<ResumeResult>;
  /** Stop new actions everywhere; reports unconfirmed stops honestly. */
  stop(resourceId: string, reason: string): Promise<StopResult>;
  /** Receive delivered files into the client's own storage. */
  receiveFiles(deliveryId: string): Promise<DeliveredFile[]>;
  /** Attach annotations (element marks) bound to observation revisions. */
  annotateTargets(
    resourceId: string,
    annotations: Array<{
      targetRef: string;
      observationId: string;
      revision: number;
      note: string;
      /** Transform revision the mark's coordinates were seen in, when a
       * frame capture backs the picker (§12.3 保留来源观察和变换版本). */
      transformRevision?: number;
    }>
  ): Promise<void>;
}

export interface ClientState {
  resourceId: string;
  controlMode: import('@keeco/interaction-contracts').ControlMode;
  controller: { subjectId: string; since: string } | null;
  currentTarget: { targetRef: string; label: string } | null;
  waitingOn: 'nothing' | 'login' | 'permission' | 'node_online' | 'agent_step' | 'human_input';
  lastFrameAt: string | null;
  resyncRequired: boolean;
}

export interface ClientEventPage {
  events: Array<{
    eventId: string;
    type:
      | 'resource.ready'
      | 'operation.started'
      | 'operation.settled'
      | 'observation.available'
      | 'control.changed'
      | 'permission.changed'
      | 'node.offline'
      | 'resource.quarantined'
      | 'resync.required';
    at: string;
    payload: Record<string, unknown>;
  }>;
  nextCursor: string | null;
}

export interface ViewNegotiation {
  resourceId: string;
  clientKind: 'web' | 'desktop' | 'mobile' | 'cli';
  presentation: import('@keeco/interaction-contracts').ClientPresentation;
}

export interface ViewSession {
  transport: import('@keeco/interaction-contracts').ViewTransport;
  /** Short-lived view ticket; bound to account/resource/audience/fence. */
  ticketRef: string;
  expiresAt: string;
  /** Presentation-only features; never widens grants (§3.3). */
  presentationFeatures: string[];
}

export interface TakeoverResult {
  controlMode: 'human';
  /** True only after the node confirmed input stop (§12.2). */
  nodeConfirmed: boolean;
  inFlightUnknown: string[];
}

export interface ResumeResult {
  controlMode: 'agent';
  fence: number;
  /** Fresh observation the agent continues from. */
  observationId: string;
  /**
   * The agent lease re-granted to the interrupted holder at handback, or null
   * when the resource had no prior agent lease to return to. Without a live
   * agent lease the next agent input stays honestly refused (retry).
   */
  regrantedLeaseId: string | null;
}

export interface StopResult {
  stopped: boolean;
  /** True while node confirmation is pending (UI shows "stopping…"). */
  stopConfirmed: boolean;
  leftovers: string[];
}

export interface DeliveredFile {
  attachmentRef: string;
  displayName: string;
  byteSize: number;
}
