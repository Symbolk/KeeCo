import { spawn, type ChildProcess } from 'node:child_process';
import { newEntityId } from '@keeco/ids';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Readable } from 'node:stream';
import type { ExecutionCommand, ExecutionReceipt } from '@keeco/contracts';
import { clip, terminateProcessGroup } from './process-lifecycle.js';
import {
  macosSystemReadRoots,
  mergeDenyRead,
  nodeArgvForHost,
  nodeRuntimeReadRoots,
  seatbeltAvailable,
  uniquePaths,
  writeToolSeatbelt
} from './sandbox-policy.js';
import type { ExecutionTarget, ToolCapability } from './target.js';

/**
 * Isolated execution target: tool code runs in a separate child process,
 * never inside the gateway. The child is spawned with a scrubbed environment
 * and speaks a line-delimited JSON protocol on stdio; responses arrive on a
 * dedicated fd so tool output on stdout cannot corrupt them.
 *
 * Security model (deliberate, not aspirational):
 * - A scrubbed environment does NOT make credentials unreachable. A same-user
 *   child can read any file its parent can (a 0600 config file included), so
 *   the bare process boundary is NOT treated as a sandbox here.
 * - Tools are therefore classified. `trust: 'trusted'` is for first-party
 *   code an operator vouches for; it may run in the plain child process.
 *   `trust: 'untrusted'` (the default) requires OS-level isolation, which is
 *   only available where a verified adapter exists (macOS Seatbelt today).
 *   Everywhere else untrusted execution is refused with `isolation_unavailable`
 *   instead of silently running with less protection than intended.
 * - Under OS isolation the child gets: no network, exec of nothing but the
 *   Node runtime (no subprocesses), writes only into a per-call scratch
 *   directory, and read denials for operator-supplied sensitive paths plus
 *   container/database socket defaults. Reads stay broad (the OS loader needs
 *   system paths); credential-bearing locations are denied explicitly.
 * - Untrusted calls always get a fresh host process, so no module cache,
 *   globals, or pending receipts can leak between calls, and a hostile tool
 *   can never observe another call's identifiers to forge its receipt.
 */

export type SandboxTrust = 'trusted' | 'untrusted';
export type SandboxIsolation = 'process' | 'os';

export interface SandboxToolEntry {
  readonly id: string;
  /** Absolute path of a module exporting run(input) → output. */
  readonly entry: string;
  readonly description?: string | undefined;
  readonly timeoutMs?: number | undefined;
  /** 'untrusted' (default) requires OS isolation; 'trusted' is for first-party
   *  code an operator explicitly vouches for. */
  readonly trust?: SandboxTrust | undefined;
  /** Registered capability version; execute() refuses version mismatches. */
  readonly version?: string | undefined;
}

export interface IsolatedTargetOptions {
  tools: SandboxToolEntry[];
  /** Default per-call timeout; the child is killed and untrusted code gets a
   *  fresh host past it. */
  timeoutMs?: number;
  id?: string;
  /**
   * 'process' (default): same-user child process boundary; only trust:'trusted'
   * tools may run. 'os': untrusted tools additionally run under the OS sandbox
   * (macOS Seatbelt via sandbox-exec); platforms without a verified adapter
   * refuse untrusted execution.
   */
  isolation?: SandboxIsolation;
  /** How long the host may take to answer the init handshake (default 10s). */
  readyTimeoutMs?: number;
  /** Maximum size of one protocol line, both directions (default 1 MiB). */
  maxMessageBytes?: number;
  /** Maximum size of a tool result the host may deliver (default 256 KiB). */
  maxOutputBytes?: number | undefined;
  /** Extra paths the OS sandbox denies reads for (config dir, key stores…).
   *  Paths ending in '*' become prefix rules. */
  denyReadPaths?: string[];
  /** Test seam: replacement host script. */
  hostPath?: string;
  /** Diagnostics hook (gateway wires it to the monitor); never throws. */
  onEvent?: (name: string, message: string) => void;
}

type ReadyResponse = { ready: true; tools: number };
type CallResponse =
  | { id: string; outcome: 'succeeded'; output: Record<string, unknown> }
  | { id: string; outcome: 'failed'; error: { code: string; message: string } };
type HostResponse = ReadyResponse | CallResponse;

interface PendingCall {
  resolve: (response: CallResponse) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** One spawned host process and its protocol state. Trusted tools share a
 *  persistent session; untrusted tools get a fresh session per call. */
interface HostSession {
  child: ChildProcess;
  buffer: string;
  pending: Map<string, PendingCall>;
  readyPromise: Promise<void> | null;
  resolveReady: (() => void) | null;
  rejectReady: ((reason: Error) => void) | null;
  readyTimer: ReturnType<typeof setTimeout> | null;
  readySeen: boolean;
  tearingDown: boolean;
  /** Stdout/stderr diagnostics budget: a flooding tool must not flood the
   *  monitor either. */
  noiseEvents: number;
}

const HOST_PATH = resolveIsolatedHostPath();

/**
 * The host must match the module that spawns it: running from `.ts` source
 * (tests, tsx) uses the sibling source so a stale `dist/` can never answer
 * for it; running from compiled `.js` uses the compiled sibling.
 */
function resolveIsolatedHostPath(): string {
  const self = fileURLToPath(import.meta.url);
  const dir = dirname(self);
  const source = join(dir, 'isolated-host.ts');
  const compiledHere = join(dir, 'isolated-host.js');
  if (self.endsWith('.ts') && existsSync(source)) return source;
  if (existsSync(compiledHere)) return compiledHere;
  const distHost = join(dir, '../../dist/execution/isolated-host.js');
  if (existsSync(distHost)) return distHost;
  if (existsSync(source)) return source;
  return compiledHere;
}

function baseReceipt(
  command: ExecutionCommand,
  outcome: ExecutionReceipt['outcome'],
  extra: Partial<ExecutionReceipt>
): ExecutionReceipt {
  return {
    attemptId: command.attemptId,
    leaseGeneration: command.leaseGeneration,
    outcome,
    ...extra
  };
}

function finiteLimit(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export class IsolatedProcessTarget implements ExecutionTarget {
  readonly id: string;
  readonly kind = 'sandbox' as const;
  readonly trusted = false;
  private readonly entries: Map<string, SandboxToolEntry>;
  private readonly defaultTimeoutMs: number;
  private readonly isolation: SandboxIsolation;
  private readonly readyTimeoutMs: number;
  private readonly maxMessageBytes: number;
  private readonly maxOutputBytes: number;
  private readonly denyReadPaths: string[];
  private readonly hostPath: string;
  private readonly onEvent: (name: string, message: string) => void;
  private trustedSession: HostSession | null = null;
  private scratchRoots: string[] = [];

  constructor(options: IsolatedTargetOptions) {
    this.id = options.id ?? 'isolated-process';
    this.defaultTimeoutMs = options.timeoutMs ?? 30_000;
    this.isolation = options.isolation ?? 'process';
    this.readyTimeoutMs = options.readyTimeoutMs ?? 10_000;
    this.maxMessageBytes = finiteLimit(options.maxMessageBytes, 1024 * 1024);
    this.maxOutputBytes = finiteLimit(options.maxOutputBytes, 256 * 1024);
    this.denyReadPaths = options.denyReadPaths ?? [];
    this.hostPath = options.hostPath ?? HOST_PATH;
    this.onEvent = options.onEvent ?? (() => undefined);
    this.entries = new Map(options.tools.map((tool) => [tool.id, tool]));
  }

  /** OS isolation is active only where a verified adapter exists. */
  get osIsolationActive(): boolean {
    return this.isolation === 'os' && seatbeltAvailable();
  }

  canExecute(capabilityId: string): boolean {
    return this.entries.has(capabilityId);
  }

  describeCapability(capabilityId: string): ToolCapability | null {
    const entry = this.entries.get(capabilityId);
    if (!entry) return null;
    return {
      id: entry.id,
      version: entry.version ?? '1.0.0',
      // Untrusted code has unknown durability: lease recovery never auto-retries it.
      sideEffect: 'external-unknown',
      ...(entry.description ? { description: entry.description } : {}),
      run: () => {
        throw new Error('sandbox capabilities execute through the isolated host');
      }
    };
  }

  /** Always resolves with a receipt — sandbox trouble becomes failed calls. */
  async execute(command: ExecutionCommand): Promise<ExecutionReceipt> {
    const entry = this.entries.get(command.capabilityId);
    if (!entry)
      return baseReceipt(command, 'failed', {
        error: {
          code: 'capability_not_registered',
          message: `Capability ${command.capabilityId} is not registered on ${this.id}`
        },
        effectReport: { sideEffect: 'external-unknown', completed: false }
      });
    const version = entry.version ?? '1.0.0';
    if (command.capabilityVersion !== version)
      return baseReceipt(command, 'failed', {
        error: {
          code: 'capability_version_mismatch',
          message: `Capability ${command.capabilityId} was dispatched at ${command.capabilityVersion} but ${this.id} registered ${version}`
        },
        effectReport: { sideEffect: 'external-unknown', completed: false }
      });
    if ((entry.trust ?? 'untrusted') === 'untrusted') {
      if (!this.osIsolationActive) {
        // The honest refusal: a same-user child process is not a sandbox, so
        // untrusted code simply does not run without real OS isolation.
        this.onEvent(
          'sandbox.rejected',
          `untrusted capability ${command.capabilityId} refused (isolation: ${this.isolation})`
        );
        return baseReceipt(command, 'failed', {
          error: {
            code: 'isolation_unavailable',
            message:
              `Untrusted capability ${command.capabilityId} was not executed: the configured ` +
              `isolation mode '${this.isolation}' is a same-user process boundary, not a security ` +
              `sandbox. Register first-party code with trust: 'trusted', or run on a platform ` +
              `with OS isolation support (macOS) using sandbox.isolation: 'os'.`
          },
          effectReport: { sideEffect: 'external-unknown', completed: false }
        });
      }
      return this.executeUntrusted(command, entry, entry.timeoutMs ?? this.defaultTimeoutMs);
    }
    if (Buffer.byteLength(JSON.stringify(command.input)) > this.maxMessageBytes)
      return baseReceipt(command, 'failed', {
        error: {
          code: 'sandbox_protocol',
          message: `call input exceeds the ${this.maxMessageBytes}-byte protocol limit`
        },
        effectReport: { sideEffect: 'external-unknown', completed: false }
      });
    let response: CallResponse;
    try {
      const session = this.ensureTrustedSession();
      await session.readyPromise!;
      response = await this.request(session, command, entry.timeoutMs ?? this.defaultTimeoutMs);
    } catch (error) {
      return baseReceipt(command, 'failed', {
        error: {
          code: 'sandbox_unavailable',
          message: error instanceof Error ? clip(error.message, 160) : 'isolated host unavailable'
        },
        effectReport: { sideEffect: 'external-unknown', completed: false }
      });
    }
    return this.receiptFor(command, response);
  }

  /** Untrusted code: OS sandbox + fresh host per call, torn down afterwards. */
  private async executeUntrusted(
    command: ExecutionCommand,
    entry: SandboxToolEntry,
    timeoutMs: number
  ): Promise<ExecutionReceipt> {
    let session: HostSession | null = null;
    let scratch: string | null = null;
    try {
      // Canonical path: seatbelt matches real vnode paths, never /tmp aliases.
      scratch = realpathSync(mkdtempSync(join(tmpdir(), 'keeco-sandbox-')));
      this.scratchRoots.push(scratch);
      const profilePath = this.writeSeatbeltProfile(scratch, [entry]);
      session = this.spawnSession({
        tools: [entry],
        scratchDir: scratch,
        profilePath
      });
      const response = await this.request(session, command, timeoutMs);
      return this.receiptFor(command, response);
    } catch (error) {
      return baseReceipt(command, 'failed', {
        error: {
          code: 'sandbox_unavailable',
          message: error instanceof Error ? clip(error.message, 160) : 'isolated host unavailable'
        },
        effectReport: { sideEffect: 'external-unknown', completed: false }
      });
    } finally {
      if (session) {
        session.tearingDown = true;
        await this.killTree(session.child, 'call_finished');
        if (this.trustedSession === session) this.trustedSession = null;
      }
      if (scratch) {
        const index = this.scratchRoots.indexOf(scratch);
        if (index >= 0) this.scratchRoots.splice(index, 1);
        rmSync(scratch, { recursive: true, force: true });
      }
    }
  }

  private receiptFor(command: ExecutionCommand, response: CallResponse): ExecutionReceipt {
    if (response.outcome === 'succeeded')
      return baseReceipt(command, 'succeeded', {
        output: response.output,
        effectReport: { sideEffect: 'external-unknown', completed: true }
      });
    return baseReceipt(command, 'failed', {
      error: response.error,
      effectReport: { sideEffect: 'external-unknown', completed: false }
    });
  }

  /** Kills the persistent host (if any) and waits for the owned tree; safe to repeat. */
  async close(): Promise<void> {
    const session = this.trustedSession;
    this.trustedSession = null;
    if (session) {
      this.failPending(session, 'sandbox_interrupted', 'isolated host shut down');
      session.tearingDown = true;
      const cleanup = await this.killTree(session.child, 'shutdown');
      if (!cleanup.released) {
        throw new Error(
          `isolated host close did not confirm containment (${cleanup.reason ?? 'unknown'}) remaining=${cleanup.remainingPids.join(',')}`
        );
      }
    }
    for (const root of this.scratchRoots.splice(0)) rmSync(root, { recursive: true, force: true });
  }

  // ---- session lifecycle -------------------------------------------------

  private ensureTrustedSession(): HostSession {
    if (this.trustedSession) return this.trustedSession;
    const session = this.spawnSession({ tools: [...this.entries.values()] });
    this.trustedSession = session;
    return session;
  }

  private spawnSession(setup: {
    tools: SandboxToolEntry[];
    scratchDir?: string;
    profilePath?: string | null;
  }): HostSession {
    const argv = this.spawnArgv(setup.scratchDir, setup.profilePath ?? null, setup.tools);
    const child = spawn(argv[0]!, argv.slice(1), {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      // Scrubbed: the isolated host gets no credentials and no configuration.
      // Under OS isolation the only value is the writable scratch directory.
      env: setup.scratchDir ? { TMPDIR: setup.scratchDir, HOME: setup.scratchDir } : {},
      // Own process group on POSIX so tree termination reaches grandchildren.
      detached: process.platform !== 'win32'
    });
    const session: HostSession = {
      child,
      buffer: '',
      pending: new Map(),
      readyPromise: null,
      resolveReady: null,
      rejectReady: null,
      readyTimer: null,
      readySeen: false,
      tearingDown: false,
      noiseEvents: 0
    };
    child.on('error', (error) => this.onChildDead(session, 'spawn_failed', error.message));
    child.on('exit', (code, signal) => {
      const detail = `isolated host exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`;
      this.onChildDead(session, 'crashed', detail);
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding('utf8').on('data', (chunk: string) => {
        // Tool diagnostics; truncated and rate-limited so a flooding tool
        // cannot flood the monitor either.
        if (session.noiseEvents >= 20) {
          if (session.noiseEvents++ === 20)
            this.onEvent('sandbox.output', 'further host output suppressed');
          return;
        }
        session.noiseEvents++;
        this.onEvent('sandbox.output', clip(chunk, 200));
      });
      stream?.on('error', () => undefined);
    }
    child.stdin?.on('error', () => undefined);
    const channel = child.stdio[3] as Readable | null;
    if (!channel) {
      this.onChildDead(session, 'spawn_failed', 'fd 3 was not piped to the isolated host');
      void this.killTree(child, 'spawn_failed');
      throw new Error('fd 3 was not piped to the isolated host');
    }
    channel.setEncoding('utf8');
    channel.on('data', (chunk: string) => this.onChannelData(session, chunk));
    channel.on('error', () => undefined);
    const init = {
      init: {
        tools: setup.tools.map(({ id, entry }) => ({ id, entry })),
        limits: { maxOutputBytes: this.maxOutputBytes }
      }
    };
    const ready = new Promise<void>((resolve, reject) => {
      session.resolveReady = resolve;
      session.rejectReady = reject;
    });
    ready.catch(() => undefined); // no unhandled rejection before a caller awaits
    session.readyPromise = ready;
    session.readyTimer = setTimeout(() => {
      this.onSessionFailure(
        session,
        'sandbox_ready_timeout',
        `isolated host did not become ready within ${this.readyTimeoutMs}ms`
      );
    }, this.readyTimeoutMs);
    try {
      child.stdin!.write(`${JSON.stringify(init)}\n`);
    } catch (error) {
      this.onChildDead(
        session,
        'spawn_failed',
        error instanceof Error ? error.message : 'init write failed'
      );
    }
    return session;
  }

  private spawnArgv(
    scratchDir: string | undefined,
    profilePath: string | null,
    tools: SandboxToolEntry[]
  ): string[] {
    const base = [process.execPath, ...nodeArgvForHost(this.hostPath)];
    if (!profilePath || !scratchDir) return base;
    const launch = writeToolSeatbelt(scratchDir, {
      denyRead: this.denyParameters(),
      readRoots: this.isolationReadRoots(tools, scratchDir)
    });
    return [...launch.argvPrefix, ...base];
  }

  private isolationReadRoots(tools: SandboxToolEntry[], scratchDir: string): string[] {
    const extra: string[] = [];
    extra.push(dirname(this.hostPath));
    try {
      extra.push(dirname(realpathSync(this.hostPath)));
    } catch {
      // Host path may be the unresolved .ts source during noEmit tests.
    }
    for (const tool of tools) {
      extra.push(dirname(tool.entry));
      try {
        extra.push(dirname(realpathSync(tool.entry)));
      } catch {
        extra.push(dirname(tool.entry));
      }
    }
    return uniquePaths([
      ...macosSystemReadRoots(),
      ...nodeRuntimeReadRoots(),
      scratchDir,
      ...extra
    ]);
  }

  /** Canonical deny list shared by the profile text and the -D parameters;
   *  entries keep their trailing '*' prefix marker. */
  private denyParameters(): string[] {
    return mergeDenyRead(this.denyReadPaths);
  }

  private writeSeatbeltProfile(scratchDir: string, tools: SandboxToolEntry[]): string {
    const launch = writeToolSeatbelt(scratchDir, {
      denyRead: this.denyParameters(),
      readRoots: this.isolationReadRoots(tools, scratchDir)
    });
    this.onEvent('sandbox.isolation', 'os isolation profile applied (seatbelt)');
    return launch.profilePath;
  }

  // ---- protocol ----------------------------------------------------------

  private onChannelData(session: HostSession, chunk: string): void {
    if (session.tearingDown) return;
    session.buffer += chunk;
    if (Buffer.byteLength(session.buffer) > this.maxMessageBytes) {
      this.protocolViolation(
        session,
        `channel exceeded ${this.maxMessageBytes} bytes without a line break`
      );
      return;
    }
    let newline = session.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = session.buffer.slice(0, newline).trim();
      session.buffer = session.buffer.slice(newline + 1);
      newline = session.buffer.indexOf('\n');
      if (!line) continue;
      let message: HostResponse;
      try {
        message = JSON.parse(line) as HostResponse;
      } catch {
        this.protocolViolation(session, `unparseable protocol line: ${clip(line, 80)}`);
        return;
      }
      if ('ready' in message) {
        const ready = message as { ready?: unknown; tools?: unknown };
        if (
          session.readySeen ||
          ready.ready !== true ||
          typeof ready.tools !== 'number' ||
          Object.keys(ready).length !== 2
        ) {
          this.protocolViolation(session, 'malformed or duplicate ready handshake');
          return;
        }
        session.readySeen = true;
        if (session.readyTimer) {
          clearTimeout(session.readyTimer);
          session.readyTimer = null;
        }
        this.onEvent('sandbox.ready', `isolated host ready with ${ready.tools} tools`);
        session.resolveReady?.();
        session.resolveReady = null;
        session.rejectReady = null;
        continue;
      }
      const parsed = this.parseCallResponse(message);
      if (!parsed) {
        this.protocolViolation(session, 'response violates the call schema');
        return;
      }
      const pending = session.pending.get(parsed.id);
      if (!pending) {
        // With one call in flight per fresh host this can only be a forged
        // receipt; on the persistent host it is still a protocol break.
        this.protocolViolation(session, `unexpected response id ${parsed.id}`);
        return;
      }
      clearTimeout(pending.timer);
      session.pending.delete(parsed.id);
      pending.resolve(parsed);
    }
  }

  /** Strict response shape: exactly id/outcome plus either output or error. */
  private parseCallResponse(message: HostResponse): CallResponse | null {
    const record = message as unknown as Record<string, unknown>;
    if (typeof record.id !== 'string' || record.id.length > 64) return null;
    if (record.outcome === 'succeeded') {
      if (
        !record.output ||
        typeof record.output !== 'object' ||
        Array.isArray(record.output) ||
        Object.keys(record).length !== 3
      )
        return null;
      if (Buffer.byteLength(JSON.stringify(record.output), 'utf8') > this.maxOutputBytes)
        return {
          id: record.id,
          outcome: 'failed',
          error: { code: 'output_limit_exceeded', message: 'Host refused an oversized tool result' }
        };
      return {
        id: record.id,
        outcome: 'succeeded',
        output: record.output as Record<string, unknown>
      };
    }
    if (record.outcome === 'failed') {
      const error = record.error as Record<string, unknown> | undefined;
      if (
        !error ||
        typeof error.code !== 'string' ||
        typeof error.message !== 'string' ||
        Object.keys(record).length !== 3
      )
        return null;
      return {
        id: record.id,
        outcome: 'failed',
        error: { code: error.code.slice(0, 120), message: error.message.slice(0, 500) }
      };
    }
    return null;
  }

  private request(
    session: HostSession,
    command: ExecutionCommand,
    timeoutMs: number
  ): Promise<CallResponse> {
    const id = newEntityId();
    const line = `${JSON.stringify({
      id,
      capabilityId: command.capabilityId,
      input: command.input
    })}\n`;
    if (Buffer.byteLength(line) > this.maxMessageBytes)
      return Promise.resolve({
        id,
        outcome: 'failed',
        error: {
          code: 'sandbox_protocol',
          message: `call input exceeds the ${this.maxMessageBytes}-byte protocol limit`
        }
      });
    return new Promise<CallResponse>((resolve) => {
      const timer = setTimeout(() => {
        // Remove from pending first so the exit sweep cannot double-settle it.
        session.pending.delete(id);
        // Tree-kill and wait for exit BEFORE the receipt: the caller must be
        // able to trust that nothing from this call is still running.
        void this.killTree(session.child, 'timeout').then(() => {
          resolve({
            id,
            outcome: 'failed',
            error: {
              code: 'sandbox_timeout',
              message: `isolated execution exceeded ${timeoutMs}ms and was killed`
            }
          });
        });
      }, timeoutMs);
      session.pending.set(id, { resolve, timer });
      try {
        session.child.stdin!.write(line);
      } catch {
        clearTimeout(timer);
        session.pending.delete(id);
        resolve({
          id,
          outcome: 'failed',
          error: { code: 'sandbox_unavailable', message: 'isolated host stopped accepting calls' }
        });
      }
    });
  }

  // ---- teardown ----------------------------------------------------------

  /** Protocol integrity is enforced, not advisory: any violation — unparseable
   *  lines, oversized frames, schema breaks, forged receipt ids, a missing or
   *  late ready handshake — kills the host and fails pending calls. */
  private protocolViolation(session: HostSession, detail: string): void {
    this.onSessionFailure(session, 'sandbox_protocol', `protocol violation: ${detail}`);
  }

  private onSessionFailure(session: HostSession, code: string, detail: string): void {
    if (session.tearingDown) return;
    session.tearingDown = true;
    this.onEvent(
      code === 'sandbox_protocol' ? 'sandbox.protocol' : 'sandbox.failure',
      clip(detail, 200)
    );
    session.rejectReady?.(new Error(detail));
    this.clearReady(session);
    this.failPending(session, code, clip(detail, 160));
    if (this.trustedSession === session) this.trustedSession = null;
    void this.killTree(session.child, code);
  }

  private onChildDead(session: HostSession, reason: string, detail: string): void {
    if (session.tearingDown) return; // expected around kills; exit was awaited there
    session.tearingDown = true;
    session.rejectReady?.(new Error(`isolated host unavailable (${reason}): ${detail}`));
    this.clearReady(session);
    this.failPending(session, 'sandbox_crashed', clip(`(${reason}) ${detail}`, 160));
    if (this.trustedSession === session) this.trustedSession = null;
    this.onEvent('sandbox.exited', clip(detail, 200));
  }

  private clearReady(session: HostSession): void {
    if (session.readyTimer) {
      clearTimeout(session.readyTimer);
      session.readyTimer = null;
    }
    session.resolveReady = null;
    session.rejectReady = null;
  }

  private failPending(session: HostSession, code: string, message: string): void {
    for (const [id, pending] of session.pending) {
      clearTimeout(pending.timer);
      session.pending.delete(id);
      pending.resolve({ id, outcome: 'failed', error: { code, message } });
    }
  }

  /** Kills the whole owned process group and resolves only after members and
   *  pipes are confirmed gone. A timeout is a cleanup failure, not success. */
  private async killTree(
    child: ChildProcess,
    reason: string
  ): Promise<{ released: boolean; remainingPids: readonly number[]; reason: string | null }> {
    this.onEvent('sandbox.killed', `isolated host killed (${reason})`);
    const result = await terminateProcessGroup(child, { graceMs: 400, confirmMs: 5_000 });
    if (!result.released) {
      this.onEvent(
        'sandbox.cleanup_failed',
        clip(`${result.reason ?? 'unconfirmed'} remaining=${result.remainingPids.join(',')}`, 200)
      );
    }
    return result;
  }
}
