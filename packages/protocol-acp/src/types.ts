/**
 * Protocol-level fact types for the ACP v1 adapter (P25c).
 *
 * These are the persisted facts the adapter owns: connections, sessions,
 * turns and permission decisions. The RUN ledger (attempts, generations,
 * receipts) stays in agent-runtime — this package never builds a second
 * execution ledger; the turn records below only BIND a turn to the real
 * RunStore run that served it.
 */

/** Agent Client Protocol v1 (frozen snapshot: tests/fixtures/protocols/official/acp). */
export const ACP_PROTOCOL_VERSION = 1;

/**
 * JSON-RPC application error codes used by the adapter. The standard codes
 * (-32700/-32600/-32601/-32602/-32603, -32800 cancelled, -32000 auth from the
 * SDK) cover the protocol-level failures; the codes below are the adapter's
 * own application band and are chosen NOT to collide with SDK statics
 * (-32000 auth, -32002 resourceNotFound, -32800 cancelled).
 */
export const ACP_ERROR = {
  /** A session method was called before `initialize` completed on this connection. */
  UNINITIALIZED: -32010,
  /** The session already has an open (non-terminal) turn; ACP prompts are serial. */
  SESSION_BUSY: -32011,
  /** Adapter admission is closed (dispose in progress). */
  ADMISSION_CLOSED: -32012,
  /** The run ledger refused the submission (fail closed). */
  SUBMISSION_REFUSED: -32013,
  /** Policy denial for an operation the caller can otherwise address. */
  FORBIDDEN: -32014,
  /** Same idempotency key already accepted with a different digest. */
  IDEMPOTENCY_CONFLICT: -32015,
  /** Remote peer/connection failure that leaves the outcome genuinely unknown. */
  UNKNOWN_OUTCOME: -32016
} as const;

export type AcpRole = 'agent' | 'client';

export type AcpSubjectKind = 'user' | 'service';

/** Scope identity every persisted fact is anchored to. */
export interface AcpScope {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly ownerSubjectKind: AcpSubjectKind;
  readonly ownerSubjectId: string;
}

export interface AcpConnectionRecord {
  readonly connectionId: string;
  readonly role: AcpRole;
  /**
   * Agent role: the local principal serving the connection. Client role: the
   * local principal on whose behalf we talk to the external agent. Never
   * derived from protocol payloads — only from the trusted auth port.
   */
  readonly scope: AcpScope;
  /** Client role only: the approved external agent this connection talks to. */
  readonly peerId: string | null;
  /** 'stdio' | 'in-process' etc. — provenance of the transport. */
  readonly transport: string;
  readonly state: 'open' | 'closed';
  readonly createdAt: Date;
  readonly closedAt: Date | null;
  /** Agent version the peer reported at initialize (fact, not authority). */
  readonly peerAgentInfo: { name: string; version: string } | null;
  readonly peerProtocolVersion: number | null;
}

export type AcpSessionState = 'active' | 'closed';

export interface AcpSessionRecord {
  /** Unique across roles: `a:<sessionId>` (agent role) or `c:<peerId>:<sessionId>`. */
  readonly sessionKey: string;
  readonly role: AcpRole;
  readonly sessionId: string;
  readonly peerId: string | null;
  readonly scope: AcpScope;
  /** The connection that currently owns the session (adoption moves it). */
  connectionId: string;
  readonly cwd: string;
  readonly additionalDirectories: readonly string[];
  readonly mcpServerNames: readonly string[];
  state: AcpSessionState;
  /** Monotonic turn counter; the claimed slot equals the last claimed seq. */
  turnSeq: number;
  readonly createdAt: Date;
  updatedAt: Date;
  readonly closedAt: Date | null;
}

export type AcpTurnState =
  /** Claimed but the binding action (submit / outbound send) has not started. */
  | 'pending'
  /** Agent role: bound to a real run. Client role: request sent. */
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  /** Refused before any external side effect (auth, policy, validation). */
  | 'refused'
  /** Terminal-unknown: stream broke, process died or timed out mid-turn. */
  | 'unknown';

export type AcpStopReason = 'end_turn' | 'max_tokens' | 'refusal' | 'cancelled';

export interface AcpTurnRecord {
  readonly turnId: string;
  readonly sessionKey: string;
  /** 1-based position within the session; unique with sessionKey. */
  readonly turnSeq: number;
  readonly role: AcpRole;
  readonly connectionId: string;
  /** Business idempotency key. Agent role: derived; client role: caller-supplied. */
  readonly idempotencyKey: string;
  /** Digest of the accepted prompt content (audit fact; ledger owns run identity). */
  readonly promptDigest: string;
  readonly promptText: string;
  /**
   * E01 referencesDigest of the ACCEPTED prior-run history this turn was
   * submitted with (null = first turn / no run-bound priors). Part of the
   * turn fact for crash-window retry and audit; the LEDGER remains the
   * history authority — this is never read back as history content.
   */
  readonly historyDigest: string | null;
  /** Agent role: the authoritative local run bound to this turn. */
  runId: string | null;
  state: AcpTurnState;
  stopReason: AcpStopReason | null;
  /** Client role: how many times the outbound request was ACTUALLY sent (0/1). */
  sendAttempts: number;
  /** For 'unknown': the class of failure that lost the outcome. */
  unknownReason: 'stream-break' | 'process-exit' | 'timeout' | null;
  /** Last agent-visible output text (settled turns; replay source for load). */
  outputText: string | null;
  failureDetail: string | null;
  readonly createdAt: Date;
  updatedAt: Date;
}

export interface AcpPermissionRequestRecord {
  /** Local id minted by the adapter (protocol has none). */
  readonly requestId: string;
  readonly role: AcpRole;
  readonly connectionId: string;
  readonly peerId: string;
  readonly sessionId: string;
  /** Correlation to the open turn when the request arrived mid-turn. */
  readonly turnId: string | null;
  readonly toolCallId: string;
  readonly options: readonly AcpPermissionOptionView[];
  outcome: 'pending' | 'selected' | 'cancelled' | 'late';
  selectedOptionId: string | null;
  /** True when the decision arrived after the turn/connection was gone. */
  late: boolean;
  readonly createdAt: Date;
  decidedAt: Date | null;
}

/** Neutral view of a protocol PermissionOption (peer-supplied, never trusted). */
export interface AcpPermissionOptionView {
  readonly optionId: string;
  readonly kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
  readonly name: string;
}

/** Terminal turn states — the slot is free for the next claim. */
export const ACP_TERMINAL_TURN_STATES: readonly AcpTurnState[] = [
  'succeeded',
  'failed',
  'cancelled',
  'refused',
  'unknown'
];

export function isTerminalTurnState(state: AcpTurnState): boolean {
  return ACP_TERMINAL_TURN_STATES.includes(state);
}

/**
 * Diagnostic observation hook: the adapter's OWN diagnostics (never protocol
 * data) flow here. stdio stays protocol-only; the host routes these to its
 * controlled stderr.
 */
export interface AcpObservationSink {
  observe(event: AcpObservationEvent): void;
}

export type AcpObservationEvent =
  | { kind: 'connection-open'; connectionId: string; role: AcpRole; peerId: string | null }
  | { kind: 'connection-close'; connectionId: string; role: AcpRole; reason: string }
  | { kind: 'stream-error'; connectionId: string; detail: string }
  | {
      kind: 'permission-decision';
      requestId: string;
      outcome: 'selected' | 'cancelled' | 'late' | 'default-deny';
      optionId: string | null;
    }
  | { kind: 'unknown-outcome'; turnId: string; reason: string }
  | { kind: 'child-stderr'; peerId: string; chunk: string }
  /** Client role: a per-turn workspace grant was minted for a peer turn. */
  | {
      kind: 'workspace-grant';
      connectionId: string;
      sessionId: string;
      turnId: string;
      allow: readonly string[];
    }
  /** Client role: the turn ended and the allow-once grant was revoked. */
  | { kind: 'workspace-grant-revoked'; connectionId: string; turnId: string; reason: string }
  /** Agent role: an admission handle was refused at the connection door. */
  | { kind: 'admission-refused'; reason: string };
