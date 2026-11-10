/**
 * Protocol-fact types shared across the A2A adapter (inbound, outbound,
 * persistence). Deliberately free of SDK imports: the protocol store (memory
 * and PostgreSQL) persists THESE shapes, and the server/client adapters
 * translate to/from the official SDK types at their own boundary.
 *
 * P25b persistence rule: the store records protocol facts only — external
 * task/context/message ids, intents, digests, remote observations. It never
 * copies the local Run state machine (the run ledger stays authoritative).
 */

/** Wire-visible task states, as serialized on the A2A 1.0 wire (proto enum names). */
export type A2AWireTaskState =
  | 'TASK_STATE_UNSPECIFIED'
  | 'TASK_STATE_SUBMITTED'
  | 'TASK_STATE_WORKING'
  | 'TASK_STATE_COMPLETED'
  | 'TASK_STATE_FAILED'
  | 'TASK_STATE_CANCELED'
  | 'TASK_STATE_INPUT_REQUIRED'
  | 'TASK_STATE_REJECTED'
  | 'TASK_STATE_AUTH_REQUIRED';

export const TERMINAL_A2A_TASK_STATES: readonly A2AWireTaskState[] = [
  'TASK_STATE_COMPLETED',
  'TASK_STATE_FAILED',
  'TASK_STATE_CANCELED',
  'TASK_STATE_REJECTED'
];

export function isTerminalA2ATaskState(state: A2AWireTaskState): boolean {
  return TERMINAL_A2A_TASK_STATES.includes(state);
}

/**
 * JSON-RPC server-error codes this adapter defines itself, inside the
 * JSON-RPC reserved implementation range (-32000..-32099). A2A standard codes
 * occupy -32001..-32009; these sit deliberately above that block and are
 * returned only in envelopes produced by this adapter.
 */
export const A2A_SERVER_ERROR = {
  /** Transport authentication missing (HTTP 401 at the bridge). */
  AUTH_REQUIRED: -32090,
  /** Authenticated principal not authorized for the operation (HTTP 403). */
  FORBIDDEN: -32091,
  /** AgentRunService.submit refused the submission (fail-closed refusals). */
  SUBMISSION_REFUSED: -32050,
  /** Same (peer, messageId) replayed with a different request digest. */
  IDEMPOTENCY_CONFLICT: -32051,
  /** The addressed published agent does not exist / is no longer published. */
  AGENT_NOT_PUBLISHED: -32052,
  /** Adapter is closed; admission is refused. */
  ADMISSION_CLOSED: -32053,
  /** Peer exceeded its inbound submission budget for the current window. */
  RATE_LIMITED: -32054,
  /** Message metadata declares a deeper keeco.a2a.depth than the configured cap. */
  RECURSION_DEPTH_EXCEEDED: -32055
} as const;

export type A2AInboundIntentState = 'pending' | 'submitted' | 'refused' | 'unknown';

/**
 * T7 recursion-depth stamp: message metadata key carrying a non-negative
 * integer — how many agent-to-agent hops this message already made inside the
 * KeeCo mesh. Outbound sends stamp `depth + 1` (own hop); the inbound side
 * refuses anything above the configured maxDepth. Foreign A2A peers that
 * never set the key count as depth 0.
 */
export const A2A_DEPTH_METADATA_KEY = 'keeco.a2a.depth';

/**
 * Inbound idempotent intent: one A2A message from one authenticated peer,
 * addressed to one agent endpoint. Business idempotency is
 * (peerKey, messageId, agentKey) with the request digest — the addressed agent
 * is part of the request semantics, so the same messageId sent to another
 * agent is a SEPARATE intent, never the other agent's run. The JSON-RPC
 * request id is deliberately NOT part of any key (it can change on every
 * retry and proves nothing about intent).
 */
export interface A2AInboundIntentRecord {
  readonly intentId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  /** Canonical authenticated transport principal (tenant/workspace/subject). */
  readonly peerKey: string;
  /** A2A Message.messageId, minted by the message creator (the remote client). */
  readonly messageId: string;
  /** sha256 over the canonical request semantics (agent + message + configuration + metadata). */
  readonly requestDigest: string;
  /** Published agent the request addressed. */
  readonly agentKey: string;
  /** External context id: the client's own contextId, or adapter-minted. */
  readonly contextId: string;
  /** Stable local idempotency key derived from (peerKey, agentKey, messageId). */
  readonly localSubmitKey: string;
  /** External task id minted by this adapter; null until the run is bound. */
  readonly externalTaskId: string | null;
  readonly runId: string | null;
  readonly state: A2AInboundIntentState;
  readonly refusalReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** External task/context/message ids mapped onto the local run ledger. */
export interface A2ATaskBindingRecord {
  readonly externalTaskId: string;
  readonly externalContextId: string;
  readonly runId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  /** Subject that submitted the run — the read/cancel authorization anchor. */
  readonly ownerSubjectId: string;
  /** Owner subject KIND: read/cancel compare the full kind+id+scope identity. */
  readonly ownerSubjectKind: 'user' | 'service';
  readonly agentKey: string;
  /** Originating external message id (inbound direction). */
  readonly originMessageId: string;
  /** Text of the originating message — protocol fact needed to render history. */
  readonly originMessageText: string | null;
  readonly createdAt: Date;
}

export type A2AOutboundIntentState =
  | 'intended'
  | 'sent'
  | 'unknown'
  | 'observed'
  | 'terminal'
  /** Definitive admission rejection by the peer (provable codes only). */
  | 'refused';

/**
 * Outbound intent: persisted BEFORE the wire send. A network failure after
 * the send leaves it 'unknown' — never silently retried, only verified later
 * through GetTask/ListTasks against the peer.
 *
 * Ownership: an intent belongs to the LOCAL principal that created it
 * (tenant/workspace/subject). The peer is the remote destination, never the
 * local caller — two principals with access to the same approved peer never
 * share, see, or take over each other's intents, including after a restart.
 */
export interface A2AOutboundIntentRecord {
  readonly intentId: string;
  readonly peerId: string;
  readonly messageId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  /** Local subject that owns the intent; the read/cancel authorization anchor. */
  readonly ownerSubjectId: string;
  readonly ownerSubjectKind: 'user' | 'service';
  /** Structured scope key: "tenant/workspace/kind/subject" (peerKeyOf shape). */
  readonly scopeKey: string;
  readonly requestDigest: string;
  /** Stable local key; one per (peerId, scopeKey, messageId). */
  readonly localSubmitKey: string;
  readonly contextId: string;
  readonly remoteTaskId: string | null;
  readonly state: A2AOutboundIntentState;
  /** Last remote task state actually observed on the wire (never inferred). */
  readonly remoteState: A2AWireTaskState | null;
  readonly remoteTerminal: boolean;
  /** A cancel was REQUESTED remotely; the remote result was not observed. */
  readonly cancelRequested: boolean;
  readonly unknownReason: 'timeout' | 'network' | 'stream-break' | 'auth' | 'remote-error' | null;
  readonly failureDetail: string | null;
  /** Count of wire sends attempted — must stay 1 for side-effectful sends. */
  readonly sendAttempts: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Card/version/credential facts cached per approved peer (from the registry). */
export interface A2APeerCardRecord {
  readonly peerId: string;
  /** Agent card JSON exactly as approved; the runtime never re-fetches it. */
  readonly cardJson: unknown;
  readonly cardVersion: string;
  /** Sealed credential reference — never a credential value. */
  readonly credentialRef: string | null;
  readonly baseUrl: string;
  readonly observedAt: Date;
}

/** Observation cursor per peer, persisted so a restarted process resumes verification. */
export interface A2AObservationCursorRecord {
  readonly peerId: string;
  readonly cursor: string;
  readonly updatedAt: Date;
}

export interface A2AProtocolStoreSnapshot {
  readonly inboundIntents: number;
  readonly taskBindings: number;
  readonly outboundIntents: number;
  readonly peerCards: number;
}
