import {
  companionNotificationBatchSchema,
  companionNotificationReceiptSchema,
  type CompanionNotificationBatch
} from '@keeco/contracts';
import {
  systemCalendarRequest,
  systemCalendarReply,
  type SystemCalendarRequest,
  type SystemCalendarReply
} from '@keeco/contracts';
import { hostNetworkTarget, hostNetworkRoute, type HostNetworkRoute } from '@keeco/contracts';
import type {
  AgendaReminderBatch,
  AgendaReminderReceipt,
  MeetingLaunchReceipt
} from '@keeco/contracts';
/**
 * OS-keychain master-key port for the managed backend.
 *
 * The desktop host owns the OS keychain (Electron `safeStorage`). The backend
 * obtains the master key from the host over a private, authenticated channel —
 * never from argv, environment, YAML, the renderer or logs. SecretsBox remains
 * responsible for AES-256-GCM; this module only supplies key material.
 *
 * Failure semantics: if the channel is configured and the keychain cannot
 * serve a key, calls fail closed with a stable code. There is deliberately no
 * `allowDevFallback` path here.
 *
 * Self-contained (Node builtins + node:crypto only) so it can be imported by
 * the API, the CLI worker and the isolated acceptance runner without pulling in
 * Electron or desktop workspace code.
 */

import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createConnection, type Socket } from 'node:net';

/** Must match apps/desktop/src/protocol.ts CONTROL_MAX_LINE_BYTES. */
const MAX_CONTROL_LINE_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_KEY_ID = 'master';

export type HostKeyErrorCode =
  | 'host_key_unavailable'
  | 'host_key_not_found'
  | 'host_key_invalid_material'
  | 'host_key_decrypt_failed'
  | 'host_key_storage_failed'
  | 'host_control_options_incomplete'
  | 'host_control_handshake_unavailable'
  | 'host_control_handshake_failed'
  | 'host_control_closed'
  | 'host_control_timeout'
  | 'system_proxy_unavailable'
  | 'system_proxy_failed'
  | 'host_control_protocol_error';

export class HostKeyError extends Error {
  readonly code: HostKeyErrorCode;

  constructor(code: HostKeyErrorCode, message: string) {
    super(message);
    this.name = 'HostKeyError';
    this.code = code;
  }
}

export interface HostControlOptions {
  socketPath: string;
  handshakePath: string;
}

/** Reads `--host-control` and `--host-control-handshake`; null when neither is set. */
export function parseHostControlOptions(argv: readonly string[]): HostControlOptions | null {
  const socket = readFlag(argv, '--host-control');
  const handshake = readFlag(argv, '--host-control-handshake');
  if (!socket.present && !handshake.present) return null;
  if (socket.value === null || handshake.value === null) {
    throw new HostKeyError(
      'host_control_options_incomplete',
      'Both --host-control and --host-control-handshake are required.'
    );
  }
  return { socketPath: socket.value, handshakePath: handshake.value };
}

export interface HostControlTransport {
  request(op: string, body: Record<string, unknown>, timeoutMs: number): Promise<unknown>;
  close(): Promise<void>;
}

export interface SocketTransportOptions {
  socketPath: string;
  handshakePath: string;
  connectTimeoutMs?: number;
  /** Injected for tests; defaults to reading the 0600 nonce file. */
  nonceReader?: (path: string) => Promise<string>;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * One multiplexed connection to the host-control listener. Concurrent requests
 * share the authenticated handshake, then use ids to match overlapping replies.
 */
export class SocketHostControlTransport implements HostControlTransport {
  private readonly options: SocketTransportOptions;
  private socket: Socket | null = null;
  private connectPromise: Promise<void> | null = null;
  private buffer = '';
  private nextId = 0;
  private readonly pending = new Map<string, PendingRequest>();
  private closed = false;
  private readonly shutdown = new AbortController();

  constructor(options: SocketTransportOptions) {
    this.options = options;
  }

  async request(op: string, body: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    await this.ensureConnected();
    return this.send(op, body, timeoutMs);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.shutdown.abort(
      new HostKeyError('host_control_closed', 'The host-control channel was closed.')
    );
    const socket = this.socket;
    this.socket = null;
    this.connectPromise = null;
    if (socket !== null) {
      socket.destroy();
    }
    this.rejectAll(new HostKeyError('host_control_closed', 'The host-control channel was closed.'));
  }

  private async ensureConnected(): Promise<void> {
    if (this.closed) {
      throw new HostKeyError('host_control_closed', 'The host-control channel was closed.');
    }
    // A socket exists while connect/hello are still pending. Only the complete
    // authenticated handshake authorizes requests to use that connection.
    if (this.connectPromise !== null) return this.connectPromise;
    if (this.socket !== null) return;
    const attempt = this.connect().catch((error: unknown) => {
      if (this.connectPromise === attempt) {
        this.connectPromise = null;
        this.rejectAll(asHostKeyError(error));
      }
      throw asHostKeyError(error);
    });
    this.connectPromise = attempt;
    return attempt;
  }

  private async connect(): Promise<void> {
    const signal = this.shutdown.signal;
    const nonce = await new Promise<string>((resolve, reject) => {
      const abort = () => {
        signal.removeEventListener('abort', abort);
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      void this.readNonce().then(
        (value) => {
          signal.removeEventListener('abort', abort);
          resolve(value);
        },
        (error) => {
          signal.removeEventListener('abort', abort);
          reject(error);
        }
      );
    });
    signal.throwIfAborted();
    const socket = createConnection({ path: this.options.socketPath });
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    socket.on('data', (chunk: string) => {
      if (this.socket === socket) this.onData(chunk);
    });
    socket.on('error', (error: NodeJS.ErrnoException) => {
      if (!this.finishSocket(socket)) return;
      this.rejectAll(
        new HostKeyError(
          error.code === 'ENOENT' ? 'host_key_unavailable' : 'host_control_closed',
          'The host-control channel is not reachable.'
        )
      );
    });
    socket.on('close', () => {
      if (!this.finishSocket(socket)) return;
      if (!this.closed) {
        this.rejectAll(
          new HostKeyError('host_control_closed', 'The host-control channel closed unexpectedly.')
        );
      }
    });

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('connect', connected);
        socket.off('error', failed);
        socket.off('close', closed);
      };
      const connected = () => {
        cleanup();
        resolve();
      };
      const failed = (error: Error) => {
        cleanup();
        reject(error);
      };
      const closed = () =>
        failed(
          new HostKeyError(
            'host_control_closed',
            'The host-control channel closed while connecting.'
          )
        );
      const timer = setTimeout(() => {
        failed(
          new HostKeyError(
            'host_control_timeout',
            'Connecting to the host-control channel timed out.'
          )
        );
        socket.destroy();
      }, this.options.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS);
      timer.unref?.();
      socket.once('connect', connected);
      socket.once('error', failed);
      socket.once('close', closed);
    });

    try {
      const hello = await this.send(
        'hello',
        { nonce },
        this.options.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS
      );
      // Mixed-version safety (D/08): a host that answers a different control
      // protocol must not be used further, even if the nonce was accepted.
      if (
        hello === null ||
        typeof hello !== 'object' ||
        Array.isArray(hello) ||
        (hello as { protocol?: unknown }).protocol !== 1
      ) {
        throw new HostKeyError(
          'host_control_protocol_error',
          'The desktop host speaks an incompatible control protocol.'
        );
      }
    } catch (error) {
      // A failed handshake closes its own connection. A late failure from an
      // already-disconnected socket must not close a newer explicit reconnect.
      if (this.socket === socket) await this.close();
      socket.destroy();
      throw asHostKeyError(error);
    }
  }

  private send(op: string, body: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    const socket = this.socket;
    if (this.closed || socket === null || socket.destroyed) {
      return Promise.reject(
        new HostKeyError('host_control_closed', 'The host-control channel is not connected.')
      );
    }
    this.nextId += 1;
    const id = `req-${this.nextId}`;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HostKeyError('host_control_timeout', 'The host-control request timed out.'));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      socket.write(`${JSON.stringify({ v: 1, id, op, ...body })}\n`);
    });
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > MAX_CONTROL_LINE_BYTES * 2 && !this.buffer.includes('\n')) {
      this.socket?.destroy();
      this.rejectAll(
        new HostKeyError('host_control_protocol_error', 'Host-control response exceeded the limit.')
      );
      return;
    }
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.handleLine(line);
      newline = this.buffer.indexOf('\n');
    }
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.socket?.destroy();
      this.rejectAll(
        new HostKeyError('host_control_protocol_error', 'Host-control response was not valid JSON.')
      );
      return;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.rejectAll(
        new HostKeyError(
          'host_control_protocol_error',
          'Host-control response has an unexpected shape.'
        )
      );
      return;
    }
    const record = parsed as Record<string, unknown>;
    const id = typeof record['id'] === 'string' ? record['id'] : null;
    const pending = id === null ? undefined : this.pending.get(id);
    if (pending === undefined) return;
    this.pending.delete(id ?? '');
    clearTimeout(pending.timer);
    if (record['ok'] === true) {
      pending.resolve(record['result']);
      return;
    }
    const error = record['error'];
    const rawCode =
      error !== null &&
      typeof error === 'object' &&
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'host_key_storage_failed';
    const code = mapHostControlCode(rawCode);
    pending.reject(new HostKeyError(code, hostControlMessage(code)));
  }

  private async readNonce(): Promise<string> {
    if (this.options.nonceReader !== undefined)
      return this.options.nonceReader(this.options.handshakePath);
    const info = await stat(this.options.handshakePath).catch(() => null);
    if (info === null || !info.isFile()) {
      throw new HostKeyError(
        'host_control_handshake_unavailable',
        'The host-control handshake file is missing; the desktop host is not running.'
      );
    }
    if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) {
      throw new HostKeyError(
        'host_control_handshake_unavailable',
        'The host-control handshake file is readable by other users.'
      );
    }
    const nonce = (await readFile(this.options.handshakePath, 'utf8')).trim();
    if (!/^[0-9a-f]{32,128}$/u.test(nonce)) {
      throw new HostKeyError(
        'host_control_handshake_unavailable',
        'The host-control handshake file is invalid.'
      );
    }
    return nonce;
  }

  private finishSocket(socket: Socket): boolean {
    // error and close can arrive in different turns; the old close must not
    // erase a replacement connection or reject its pending requests.
    if (this.socket !== socket) return false;
    this.socket = null;
    this.connectPromise = null;
    this.buffer = '';
    return true;
  }

  private rejectAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(error);
    }
  }
}

/** Key material port consumed by startup wiring (SecretsBox). */
export interface MasterKeyProvider {
  resolveMasterKey(): Promise<string>;
}

/**
 * A02's frozen neutral port (interfaces.md §3), duplicated structurally so
 * this module stays self-contained (the boundary guard forbids importing
 * workspace packages here). `HostKeyProvider` is assignable to the version
 * A02 lands in `@keeco/secrets`; no cast is needed at the wiring site.
 */
export type MasterKeyState = 'available' | 'locked' | 'missing' | 'unsupported';

export interface MasterKeyMaterial {
  keyId: string;
  /** Exactly 32 bytes. */
  key: Uint8Array;
}

export interface HostMasterKeyProvider {
  state(): Promise<MasterKeyState>;
  current(): Promise<MasterKeyMaterial>;
  /** Returns null when the key id was never stored; throws on a broken channel. */
  historical(keyId: string): Promise<MasterKeyMaterial | null>;
  rotate?(next: MasterKeyMaterial): Promise<void>;
  /**
   * Every stored key id except the active one, newest first — the same set
   * `resolveKeyRing()` returns, in the form `SecretsAccess.box()` consumes to
   * widen its keyring for a rotation window (secrets `HostMasterKeyProvider`
   * optional method; without it freshly rotated old rows may not decrypt
   * until the host migrates them).
   */
  retiredKeyIds?(): Promise<readonly string[]>;
}

export interface HostKeyProviderOptions {
  projectTransport?: () => HostControlTransport;
  transport: HostControlTransport;
  keyId?: string;
  timeoutMs?: number;
}

/**
 * Reads the active key from the host vault. A missing entry is created once:
 * the host is the only writer, and the key is generated in this process and
 * immediately stored in the OS keychain. A failed store aborts startup.
 */
export class HostKeyProvider implements MasterKeyProvider, HostMasterKeyProvider {
  private readonly transport: HostControlTransport;
  private readonly keyId: string;
  private readonly timeoutMs: number;
  private agendaRemindersSupported: boolean | undefined;

  constructor(private readonly options: HostKeyProviderOptions) {
    this.transport = options.transport;
    this.keyId = options.keyId ?? DEFAULT_KEY_ID;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async chooseProjectDirectory(): Promise<string | null> {
    // A native dialog may remain open while the normal vault channel serves requests.
    const transport = this.options.projectTransport?.() ?? this.transport;
    let result: unknown;
    try {
      result = await transport.request('project.choose', {}, 180_000);
    } finally {
      if (transport !== this.transport) await transport.close();
    }
    if (
      !result ||
      typeof result !== 'object' ||
      !('path' in result) ||
      (result.path !== null && typeof result.path !== 'string')
    )
      throw new HostKeyError('host_control_protocol_error', 'Invalid project selection.');
    return result.path as string | null;
  }

  async userTerminalsAvailable(): Promise<boolean> {
    const info = await this.transport.request('host.info', {}, this.timeoutMs);
    return (
      !!info && typeof info === 'object' && 'userTerminals' in info && info.userTerminals === true
    );
  }

  async deferHeavyMaintenance(): Promise<boolean> {
    const info = await this.transport.request('host.info', {}, this.timeoutMs);
    return (
      !!info && typeof info === 'object' && 'onBatteryPower' in info && info.onBatteryPower === true
    );
  }

  async companionNotificationsAvailable(): Promise<boolean> {
    const info = await this.transport.request('host.info', {}, this.timeoutMs);
    return (
      !!info &&
      typeof info === 'object' &&
      'companionNotifications' in info &&
      info.companionNotifications === true
    );
  }
  async syncCompanionNotifications(batch: CompanionNotificationBatch) {
    if (!(await this.companionNotificationsAvailable()))
      return { supported: false, shown: [], failed: [] };
    const result = await this.transport.request(
      'companion.notifications',
      {
        batch: companionNotificationBatchSchema.parse(batch)
      },
      this.timeoutMs
    );
    return companionNotificationReceiptSchema.parse(result);
  }

  async syncAgendaReminders(batch: AgendaReminderBatch): Promise<AgendaReminderReceipt> {
    if (this.agendaRemindersSupported === undefined) {
      const info = await this.transport.request('host.info', {}, this.timeoutMs);
      this.agendaRemindersSupported =
        !!info &&
        typeof info === 'object' &&
        'agendaReminders' in info &&
        info.agendaReminders === true;
    }
    if (!this.agendaRemindersSupported) return { supported: false, shown: [], failed: [] };
    const result = await this.transport.request('agenda.reminders', { batch }, this.timeoutMs);
    if (
      !result ||
      typeof result !== 'object' ||
      !('supported' in result) ||
      typeof result.supported !== 'boolean' ||
      !('shown' in result) ||
      !Array.isArray(result.shown) ||
      result.shown.length > 32 ||
      !('failed' in result) ||
      !Array.isArray(result.failed) ||
      result.failed.length > 32 ||
      [...result.shown, ...result.failed].some(
        (item) => !item || typeof item.eventId !== 'string' || typeof item.revision !== 'string'
      )
    )
      throw new HostKeyError('host_control_protocol_error', 'Invalid agenda notification receipt.');
    return result as AgendaReminderReceipt;
  }

  async systemCalendar(body: SystemCalendarRequest): Promise<SystemCalendarReply> {
    const request = systemCalendarRequest.parse(body);
    const info = await this.transport.request('host.info', {}, this.timeoutMs);
    if (
      !info ||
      typeof info !== 'object' ||
      !('systemCalendar' in info) ||
      info.systemCalendar !== true
    )
      return { permission: 'unavailable' };
    const transport = this.options.projectTransport?.() ?? this.transport;
    try {
      return systemCalendarReply.parse(
        await transport.request(
          'agenda.calendar',
          { request },
          request.action === 'authorize' ? 185_000 : 35_000
        )
      );
    } finally {
      if (transport !== this.transport) await transport.close();
    }
  }

  async openMeetingUrl(url: string, meetingCode?: string): Promise<MeetingLaunchReceipt> {
    try {
      const result = await this.transport.request(
        'meeting.open',
        { url, ...(meetingCode ? { meetingCode } : {}) },
        this.timeoutMs
      );
      if (
        !result ||
        typeof result !== 'object' ||
        !('requested' in result) ||
        result.requested !== true
      )
        throw new Error('meeting_open_unconfirmed');
      return {
        requested: true,
        target:
          'target' in result && (result.target === 'client' || result.target === 'web')
            ? result.target
            : 'external'
      };
    } catch {
      throw Object.assign(new Error('无法确认桌面宿主已打开会议，请检查客户端版本并重试。'), {
        statusCode: 503
      });
    }
  }

  async resolveSystemProxy(url: string): Promise<HostNetworkRoute> {
    const target = hostNetworkTarget.parse(url);
    const transport = this.options.projectTransport?.() ?? this.transport;
    try {
      const info = await transport.request('host.info', {}, this.timeoutMs);
      if (
        !info ||
        typeof info !== 'object' ||
        !('systemProxy' in info) ||
        info.systemProxy !== true
      )
        throw new HostKeyError(
          'system_proxy_unavailable',
          'The desktop host does not support system proxy resolution.'
        );
      return hostNetworkRoute.parse(
        await transport.request('network.resolveProxy', { url: target }, this.timeoutMs)
      );
    } finally {
      if (transport !== this.transport) await transport.close();
    }
  }

  async resolveMasterKey(): Promise<string> {
    try {
      return await this.read(this.keyId);
    } catch (error) {
      if (!(error instanceof HostKeyError) || error.code !== 'host_key_not_found') throw error;
      return this.create();
    }
  }

  /**
   * Rotation ring: `master` is active, other stored key ids are previous keys
   * (newest id first by lexical sort). A02 drives rotation writes.
   */
  async resolveKeyRing(): Promise<{ masterKey: string; previousMasterKeys: string[] }> {
    const masterKey = await this.resolveMasterKey();
    const listed = await this.transport.request('vault.list', {}, this.timeoutMs);
    const keyIds = parseKeyIds(listed)
      .filter((keyId) => keyId !== this.keyId)
      .sort()
      .reverse();
    const previousMasterKeys: string[] = [];
    for (const keyId of keyIds) {
      try {
        previousMasterKeys.push(await this.read(keyId));
      } catch (error) {
        if (error instanceof HostKeyError && error.code === 'host_key_not_found') continue;
        throw error;
      }
    }
    return { masterKey, previousMasterKeys };
  }

  status(): Promise<unknown> {
    return this.transport.request('vault.status', {}, this.timeoutMs);
  }

  /** A02 neutral port: `locked` is never reported by this host today. */
  async state(): Promise<MasterKeyState> {
    let snapshot: unknown;
    try {
      snapshot = await this.transport.request('vault.status', {}, this.timeoutMs);
    } catch (error) {
      if (error instanceof HostKeyError && error.code === 'host_key_unavailable')
        return 'unsupported';
      throw error;
    }
    if (!isVaultAvailable(snapshot)) return 'unsupported';
    const listed = await this.transport.request('vault.list', {}, this.timeoutMs);
    return parseKeyIds(listed).includes(this.keyId) ? 'available' : 'missing';
  }

  async current(): Promise<MasterKeyMaterial> {
    return { keyId: this.keyId, key: decodeMasterKey(await this.resolveMasterKey()) };
  }

  async historical(keyId: string): Promise<MasterKeyMaterial | null> {
    if (!KEY_ID_PATTERN.test(keyId)) {
      throw new HostKeyError('host_key_invalid_material', 'The key id is malformed.');
    }
    try {
      return { keyId, key: decodeMasterKey(await this.read(keyId)) };
    } catch (error) {
      if (error instanceof HostKeyError && error.code === 'host_key_not_found') return null;
      throw error;
    }
  }

  /**
   * Every stored key id except the active one, newest first — the same set
   * `resolveKeyRing()` returns, in the form `SecretsAccess.box()` consumes to
   * widen its keyring for a rotation window. A broken vault propagates its
   * typed error rather than reporting "no retired keys".
   */
  async retiredKeyIds(): Promise<readonly string[]> {
    const listed = await this.transport.request('vault.list', {}, this.timeoutMs);
    return parseKeyIds(listed)
      .filter((keyId) => keyId !== this.keyId)
      .sort()
      .reverse();
  }

  /** Writes a new key alongside the active one; callers migrate ciphertext. */
  async rotate(next: MasterKeyMaterial): Promise<void> {
    if (!KEY_ID_PATTERN.test(next.keyId)) {
      throw new HostKeyError('host_key_invalid_material', 'The key id is malformed.');
    }
    if (next.key.length !== 32) {
      throw new HostKeyError('host_key_invalid_material', 'A master key must be exactly 32 bytes.');
    }
    const masterKey = Buffer.from(next.key).toString('base64');
    if (!isCanonicalMasterKey(masterKey)) {
      throw new HostKeyError('host_key_invalid_material', 'The master key is not canonical.');
    }
    await this.transport.request('vault.put', { keyId: next.keyId, masterKey }, this.timeoutMs);
  }

  async close(): Promise<void> {
    await this.transport.close();
  }

  private async read(keyId: string): Promise<string> {
    const result = await this.transport.request('vault.get', { keyId }, this.timeoutMs);
    if (result === null || typeof result !== 'object') {
      throw new HostKeyError(
        'host_control_protocol_error',
        'vault.get returned an unexpected result.'
      );
    }
    const masterKey = (result as { masterKey?: unknown }).masterKey;
    if (typeof masterKey !== 'string' || !isCanonicalMasterKey(masterKey)) {
      throw new HostKeyError(
        'host_key_invalid_material',
        'The host returned invalid key material.'
      );
    }
    return masterKey;
  }

  private async create(): Promise<string> {
    const masterKey = randomBytes(32).toString('base64');
    await this.transport.request('vault.put', { keyId: this.keyId, masterKey }, this.timeoutMs);
    return masterKey;
  }
}

/**
 * Startup convenience: null when the backend is not desktop-managed (cloud /
 * standard profile). Configured-but-unavailable throws, so a local profile can
 * never silently fall back to a dev key.
 */
export function createHostKeyProviderFromArgv(
  argv: readonly string[],
  options?: { timeoutMs?: number }
): HostKeyProvider | null {
  const parsed = parseHostControlOptions(argv);
  if (parsed === null) return null;
  const transport = new SocketHostControlTransport({
    socketPath: parsed.socketPath,
    handshakePath: parsed.handshakePath,
    ...(options?.timeoutMs !== undefined ? { connectTimeoutMs: options.timeoutMs } : {})
  });
  return new HostKeyProvider({
    projectTransport: () => new SocketHostControlTransport(parsed),
    transport,
    ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {})
  });
}

/** Resolves `{masterKey, previousMasterKeys}` for SecretsBox wiring. */
export async function loadSecretsOptionsFromHostControl(
  argv: readonly string[],
  options?: { timeoutMs?: number }
): Promise<{ masterKey: string; previousMasterKeys: string[] } | null> {
  const provider = createHostKeyProviderFromArgv(argv, options);
  if (provider === null) return null;
  try {
    return await provider.resolveKeyRing();
  } finally {
    await provider.close().catch(() => undefined);
  }
}

export function isCanonicalMasterKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 44) return false;
  if (!/^[A-Za-z0-9+/]{43}=$/u.test(value)) return false;
  const raw = Buffer.from(value, 'base64');
  return raw.length === 32 && raw.toString('base64') === value;
}

const KEY_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/u;

function decodeMasterKey(base64: string): Uint8Array {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) {
    throw new HostKeyError('host_key_invalid_material', 'The host returned invalid key material.');
  }
  return new Uint8Array(key);
}

function isVaultAvailable(snapshot: unknown): boolean {
  return (
    snapshot !== null &&
    typeof snapshot === 'object' &&
    (snapshot as { state?: unknown }).state === 'available'
  );
}

function parseKeyIds(result: unknown): string[] {
  if (result === null || typeof result !== 'object') return [];
  const keyIds = (result as { keyIds?: unknown }).keyIds;
  if (!Array.isArray(keyIds)) return [];
  return keyIds.filter(
    (value): value is string => typeof value === 'string' && KEY_ID_PATTERN.test(value)
  );
}

function readFlag(
  argv: readonly string[],
  flag: string
): { present: boolean; value: string | null } {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === flag) {
      const next = argv[index + 1];
      return { present: true, value: next === undefined || next.startsWith('--') ? null : next };
    }
    if (arg.startsWith(`${flag}=`)) {
      const value = arg.slice(flag.length + 1);
      return { present: true, value: value === '' ? null : value };
    }
  }
  return { present: false, value: null };
}

function asHostKeyError(error: unknown): HostKeyError {
  if (error instanceof HostKeyError) return error;
  return new HostKeyError('host_key_unavailable', 'The host-control channel is unavailable.');
}

/**
 * Host-side control error codes (`apps/desktop/src/control-core.ts`) mapped to
 * this module's codes. The two vocabularies differ by prefix (`control_*` vs
 * `host_control_*`), so passing the raw string through would silently downgrade
 * a rejected handshake to a generic storage failure. Unknown codes stay
 * generic on purpose: a newer host's new code must not be invented here.
 */
const HOST_CODE_MAP: Readonly<Record<string, HostKeyErrorCode>> = {
  system_proxy_unavailable: 'system_proxy_unavailable',
  system_proxy_failed: 'system_proxy_failed',
  host_key_unavailable: 'host_key_unavailable',
  host_key_not_found: 'host_key_not_found',
  host_key_invalid_material: 'host_key_invalid_material',
  host_key_decrypt_failed: 'host_key_decrypt_failed',
  host_key_storage_failed: 'host_key_storage_failed',
  control_handshake_failed: 'host_control_handshake_failed',
  control_handshake_required: 'host_control_handshake_failed',
  control_handshake_duplicate: 'host_control_protocol_error',
  control_version_unsupported: 'host_control_protocol_error',
  control_op_unknown: 'host_control_protocol_error',
  control_request_invalid: 'host_control_protocol_error',
  control_json_invalid: 'host_control_protocol_error',
  control_line_too_large: 'host_control_protocol_error',
  host_key_id_invalid: 'host_control_protocol_error',
  file_token_invalid: 'host_control_protocol_error'
};

function mapHostControlCode(rawCode: string): HostKeyErrorCode {
  return HOST_CODE_MAP[rawCode] ?? 'host_key_storage_failed';
}

function hostControlMessage(code: HostKeyErrorCode): string {
  switch (code) {
    case 'system_proxy_unavailable':
      return 'The desktop host does not support system proxy resolution.';
    case 'system_proxy_failed':
      return 'The system proxy route could not be resolved.';
    case 'host_key_not_found':
      return 'No key is stored under that key id.';
    case 'host_key_unavailable':
      return 'The OS keychain is not available on this host.';
    case 'host_key_invalid_material':
      return 'The host returned invalid key material.';
    case 'host_key_decrypt_failed':
      return 'The stored key could not be decrypted by the OS keychain.';
    case 'host_control_handshake_failed':
      return 'The host-control handshake was rejected.';
    case 'host_control_timeout':
      return 'The host-control request timed out.';
    case 'host_control_protocol_error':
      return 'The host-control response was invalid.';
    case 'host_key_storage_failed':
    default:
      return 'The host key operation failed.';
  }
}
