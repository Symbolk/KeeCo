import type { AgentRunService, RunHistoryReader, RunStore } from '@keeco/agent-runtime';
import {
  AcpAdmissionAuthority,
  AcpAgentRole,
  webReadableFromNode,
  webWritableFromNode,
  type AcpAdmissionGrant,
  type AcpAdmissionSubject,
  type AcpAgentConnection,
  type AcpAgentProfile,
  type AcpAuthorizationPort,
  type AcpObservationSink,
  type AcpProtocolStore,
  type AcpSessionProjection
} from '@keeco/protocol-acp';

/**
 * `keeco acp serve` — AGENT role over process stdio (P25c round 3,
 * item 4). This module is deliberately THIN and PURE with respect to the
 * process: it reads NO environment variables and reads nothing from disk;
 * every dependency (stores, run service, authorization, streams) arrives as
 * an explicit argument, configuration as an already-validated object. The
 * CLI command registration and bootstrap wiring belong to the application
 * root (see P25c.md wiring list).
 *
 * Channel discipline: stdout carries PROTOCOL ONLY (the SDK's ndjson
 * stream); every diagnostic goes to the caller-provided bounded, redacted
 * stderr sink. Admission is REQUIRED — a stdio connection without a
 * host-minted admission handle is refused; a local process is not a
 * principal by itself (C4).
 */

export interface AcpServeConfigInput {
  /** Served agent identity (from validated YAML / explicit args). */
  readonly agentInfo: { readonly name: string; readonly title?: string; readonly version: string };
  /** Published agent profile (run-declared tool policy). */
  readonly profile: AcpAgentProfile;
  readonly pollIntervalMs?: number;
  readonly maxLineBytes?: number;
  readonly closeGraceMs?: number;
  readonly turnTimeoutMs?: number | null;
  /** Admission lifetime for minted handles (default 60s). */
  readonly admissionTtlMs?: number;
  /**
   * Kicks the run service after a submission (e.g. `() => void
   * runService.drain(50)`); without it submitted runs sit in the ledger.
   */
  readonly kickExecution?: () => void;
}

export interface AcpServeDeps {
  readonly authorization: AcpAuthorizationPort;
  readonly runService: AgentRunService;
  readonly runStore: RunStore;
  readonly protocolStore: AcpProtocolStore;
  readonly history?: RunHistoryReader | null;
  readonly executionScope?: { readonly tenantId: string; readonly workspaceId: string } | null;
  /** B08 single-loop routing after a durable accept (R09.2; absent = legacy). */
  readonly routeRun?: (run: {
    readonly id: string;
    readonly tenantId: string;
  }) => Promise<'bridge' | 'legacy' | 'unrouted'>;
  /** P11/V94 bridge-loop convergence after a durable cancel (best-effort). */
  readonly cancelBridgedRun?: (runId: string) => Promise<boolean>;
  /** US11 unified-Session projection (see AcpAgentRoleDeps.sessionProjection). */
  readonly sessionProjection?: AcpSessionProjection | null;
  readonly observe?: AcpObservationSink | null;
  readonly now?: () => Date;
}

export interface AcpServeRole {
  readonly role: AcpAgentRole;
  readonly authority: AcpAdmissionAuthority;
  /** Host-side minting of one connection's admission grant. */
  admit(subject: AcpAdmissionSubject, ttlMs?: number): AcpAdmissionGrant;
}

/** Builds the agent role + its admission authority. No IO, no env, no clock reads of its own. */
export function createAcpServeRole(config: AcpServeConfigInput, deps: AcpServeDeps): AcpServeRole {
  const authority = new AcpAdmissionAuthority({
    ...(config.admissionTtlMs !== undefined ? { defaultTtlMs: config.admissionTtlMs } : {}),
    ...(deps.now !== undefined ? { now: deps.now } : {})
  });
  const role = new AcpAgentRole({
    authorization: deps.authorization,
    runService: deps.runService,
    runStore: deps.runStore,
    protocolStore: deps.protocolStore,
    ...(deps.history !== undefined ? { history: deps.history } : {}),
    ...(deps.executionScope !== undefined ? { executionScope: deps.executionScope } : {}),
    ...(deps.routeRun !== undefined ? { routeRun: deps.routeRun } : {}),
    ...(deps.cancelBridgedRun !== undefined ? { cancelBridgedRun: deps.cancelBridgedRun } : {}),
    // C4: serving over stdio REQUIRES a host admission handle.
    admission: { authority, required: true },
    ...(deps.sessionProjection !== undefined ? { sessionProjection: deps.sessionProjection } : {}),
    config: {
      agentInfo: config.agentInfo,
      profile: config.profile,
      ...(config.pollIntervalMs !== undefined ? { pollIntervalMs: config.pollIntervalMs } : {}),
      ...(config.maxLineBytes !== undefined ? { maxLineBytes: config.maxLineBytes } : {}),
      ...(config.closeGraceMs !== undefined ? { closeGraceMs: config.closeGraceMs } : {}),
      ...(config.turnTimeoutMs !== undefined ? { turnTimeoutMs: config.turnTimeoutMs } : {}),
      ...(config.kickExecution !== undefined ? { kickExecution: config.kickExecution } : {}),
      ...(deps.observe !== undefined ? { observe: deps.observe } : {})
    }
  });
  return {
    role,
    authority,
    admit: (subject, ttlMs) =>
      authority.mint({ subject, ...(ttlMs !== undefined ? { ttlMs } : {}) })
  };
}

const DIAGNOSTIC_TOTAL_BUDGET = 8 * 1024;
const DIAGNOSTIC_LINE_LIMIT = 2 * 1024;
const REDACT_KEY =
  /(authorization|token|secret|password|api[-_]?key|cookie|credential)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi;

/** Redacts credential-shaped values from a diagnostic line. */
export function redactDiagnosticLine(line: string): string {
  return line.replace(REDACT_KEY, '$1$2***');
}

/**
 * Bounded, redacted stderr diagnostics: per-line clip, total byte budget,
 * then suppression with one final notice. Nothing unbounded ever reaches
 * the diagnostic channel.
 */
export function createBoundedDiagnostics(
  write: (line: string) => void,
  options: { totalBudget?: number; lineLimit?: number } = {}
): (line: string) => void {
  const totalBudget = options.totalBudget ?? DIAGNOSTIC_TOTAL_BUDGET;
  const lineLimit = options.lineLimit ?? DIAGNOSTIC_LINE_LIMIT;
  let spent = 0;
  let exhausted = false;
  return (line) => {
    if (exhausted) return;
    const clipped = line.length > lineLimit ? `${line.slice(0, lineLimit)}…` : line;
    const bytes = Buffer.byteLength(clipped, 'utf8');
    if (spent + bytes > totalBudget) {
      exhausted = true;
      write('diagnostics budget exhausted; further output suppressed');
      return;
    }
    spent += bytes;
    write(redactDiagnosticLine(clipped));
  };
}

export interface AcpStdioServing {
  /** Resolves with the opened (admission-authenticated) connection. */
  readonly connection: Promise<AcpAgentConnection>;
  /** Settles when the protocol stream ends and the connection is closed. */
  readonly done: Promise<void>;
}

/**
 * Serves one admission-authenticated agent connection over explicit byte
 * streams. `stdout` receives PROTOCOL ONLY; `diagnostics` receives bounded,
 * redacted diagnostic lines (route it to stderr). The admission handle is an
 * explicit argument the host minted out-of-band — never an env read.
 */
export function serveAcpOverStdio(input: {
  readonly serve: AcpServeRole;
  readonly admissionHandle: string;
  readonly stdin: NodeJS.ReadableStream & { [Symbol.asyncIterator](): AsyncIterator<Uint8Array> };
  readonly stdout: NodeJS.WritableStream;
  readonly diagnostics: (line: string) => void;
}): AcpStdioServing {
  // The pair: the agent connection (admission-authenticated) plus the SDK
  // connection whose `closed` promise is the stream-end signal. serveStdio
  // already wires stream-end into the connection's own markClosed.
  const opened = (async () => {
    const agentConnection = await input.serve.role.openConnection({
      transport: 'stdio:process',
      metadata: {},
      admission: { handle: input.admissionHandle }
    });
    const sdk = agentConnection.serveStdio({
      output: webWritableFromNode(input.stdout),
      input: webReadableFromNode(input.stdin)
    });
    return { agentConnection, sdk };
  })();
  const connection = opened.then((pair) => pair.agentConnection);
  const done = opened
    .then(async (pair) => {
      await pair.sdk.closed;
      input.diagnostics('acp serve: protocol stream ended');
    })
    .catch((error) => {
      input.diagnostics(
        `acp serve ended: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  return { connection, done };
}
