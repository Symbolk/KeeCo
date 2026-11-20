import { pipeline, type Duplex } from 'node:stream';
import { WebSocket, createWebSocketStream } from 'ws';
import { z } from 'zod';
import { isEntityId, newEntityId } from '@keeco/ids';
import { PeerTrustError } from '@keeco/identity';

export const PEER_RELAY_CONNECTIVITY_PROTOCOL = 'keeco.device-relay.v3';
export const PEER_RELAY_PROTOCOL = 'keeco.device-relay.v1';
export const PEER_RELAY_BOOTSTRAP_PROTOCOL = 'keeco.device-relay.v2';
export const PEER_RELAY_PATH = '/api/v1/device-relay';
const id = z.string().refine(isEntityId);
const bootstrapSchema = z.strictObject({
  invitationId: id,
  ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/)
});
export type PeerBootstrapTicket = z.infer<typeof bootstrapSchema>;
const openSchema = z
  .object({
    version: z.literal(1),
    type: z.literal('open'),
    requestId: id,
    targetDeviceId: id,
    bootstrap: bootstrapSchema.optional(),
    controlOnly: z.literal(true).optional()
  })
  .strict();
const offerSchema = z
  .object({
    version: z.literal(1),
    type: z.literal('offer'),
    channelId: id,
    sourceDeviceId: id,
    bootstrap: bootstrapSchema.optional(),
    controlOnly: z.literal(true).optional()
  })
  .strict();
const openedSchema = z
  .object({ version: z.literal(1), type: z.literal('opened'), requestId: id, channelId: id })
  .strict();
const readySchema = z
  .object({
    version: z.literal(1),
    type: z.literal('ready'),
    deviceId: id,
    instanceId: id,
    bootstrap: z.literal(true).optional(),
    controlOnly: z.literal(true).optional(),
    stunServers: z.array(z.string().max(300)).max(2).optional()
  })
  .strict();
const send = (socket: WebSocket, value: unknown) => socket.send(JSON.stringify(value));
const decode = (data: Buffer | ArrayBuffer | Buffer[]) => JSON.parse(data.toString()) as unknown;

export interface RelayPrincipal {
  deviceId: string;
  instanceId: string;
}
interface Channel {
  source: string;
  target: string;
  sockets: Map<string, WebSocket>;
  timer: ReturnType<typeof setTimeout>;
  close(): void;
}
/** Ephemeral routing only. No task, grant, file or receipt is stored by the relay. */
export class PeerRelayHub {
  private readonly controls = new Map<string, WebSocket>();
  private readonly instances = new Map<string, string>();
  private readonly channels = new Map<string, Channel>();
  private readonly rates = new Map<string, { start: number; count: number }>();
  private closed = false;
  constructor(private readonly stunServers: string[] = []) {}

  control(socket: WebSocket, principal: RelayPrincipal, valid: () => Promise<boolean>): void {
    if (this.closed || this.controls.has(principal.deviceId) || this.controls.size >= 256) {
      socket.close(1008, 'relay_unavailable');
      return;
    }
    this.controls.set(principal.deviceId, socket);
    this.instances.set(principal.deviceId, principal.instanceId);
    this.watch(socket, valid);
    send(socket, {
      version: 1,
      type: 'ready',
      ...principal,
      ...([PEER_RELAY_BOOTSTRAP_PROTOCOL, PEER_RELAY_CONNECTIVITY_PROTOCOL].includes(
        socket.protocol
      )
        ? { bootstrap: true }
        : {}),
      ...(socket.protocol === PEER_RELAY_CONNECTIVITY_PROTOCOL
        ? { controlOnly: true, stunServers: this.stunServers }
        : {})
    });
    socket.on('message', (data, binary) => {
      void (async () => {
        if (binary || data.toString().length > 2048 || !(await valid())) throw new Error();
        const input = openSchema.parse(decode(data));
        const now = Date.now();
        for (const [key, rate] of this.rates) if (rate.start + 60000 <= now) this.rates.delete(key);
        const rate = this.rates.get(principal.deviceId) ?? { start: now, count: 0 };
        this.rates.set(principal.deviceId, rate);
        if (++rate.count > 60 || this.channels.size >= 256) throw new Error();
        const target = this.controls.get(input.targetDeviceId);
        if (
          !target ||
          this.instances.get(input.targetDeviceId) !== principal.instanceId ||
          input.targetDeviceId === principal.deviceId ||
          (input.bootstrap &&
            (![PEER_RELAY_BOOTSTRAP_PROTOCOL, PEER_RELAY_CONNECTIVITY_PROTOCOL].includes(
              socket.protocol
            ) ||
              ![PEER_RELAY_BOOTSTRAP_PROTOCOL, PEER_RELAY_CONNECTIVITY_PROTOCOL].includes(
                target.protocol
              ))) ||
          (input.controlOnly &&
            (socket.protocol !== PEER_RELAY_CONNECTIVITY_PROTOCOL ||
              target.protocol !== PEER_RELAY_CONNECTIVITY_PROTOCOL))
        ) {
          send(socket, { version: 1, type: 'unavailable', requestId: input.requestId });
          return;
        }
        if (
          [...this.channels.values()].filter(
            (c) =>
              c.source === principal.deviceId ||
              c.target === principal.deviceId ||
              c.source === input.targetDeviceId ||
              c.target === input.targetDeviceId
          ).length >= 8
        )
          throw new Error();
        const channelId = newEntityId();
        const channel: Channel = {
          source: principal.deviceId,
          target: input.targetDeviceId,
          sockets: new Map(),
          timer: setTimeout(() => channel.close(), 10000),
          close: () => {
            this.channels.delete(channelId);
            clearTimeout(channel.timer);
            for (const ws of channel.sockets.values()) ws.terminate();
          }
        };
        this.channels.set(channelId, channel);
        send(target, {
          version: 1,
          type: 'offer',
          channelId,
          sourceDeviceId: principal.deviceId,
          ...(input.bootstrap ? { bootstrap: input.bootstrap } : {}),
          ...(input.controlOnly ? { controlOnly: true } : {})
        });
        send(socket, { version: 1, type: 'opened', requestId: input.requestId, channelId });
      })().catch(() => socket.close(1008, 'relay_rejected'));
    });
    socket.once('close', () => {
      if (this.controls.get(principal.deviceId) === socket) {
        this.controls.delete(principal.deviceId);
        this.instances.delete(principal.deviceId);
      }
      for (const c of this.channels.values())
        if (c.source === principal.deviceId || c.target === principal.deviceId) c.close();
    });
  }

  channel(
    socket: WebSocket,
    channelId: string,
    principal: RelayPrincipal,
    valid: () => Promise<boolean>
  ): void {
    const c = this.channels.get(channelId);
    if (
      this.closed ||
      !c ||
      this.instances.get(principal.deviceId) !== principal.instanceId ||
      ![c.source, c.target].includes(principal.deviceId) ||
      c.sockets.has(principal.deviceId)
    ) {
      socket.close(1008, 'relay_rejected');
      return;
    }
    c.sockets.set(principal.deviceId, socket);
    this.watch(socket, valid);
    socket.once('close', c.close);
    // No TLS bytes may be sent before BOTH authenticated endpoints have joined.
    const early = () => c.close();
    socket.on('message', early);
    if (c.sockets.size !== 2) return;
    clearTimeout(c.timer);
    c.timer = setTimeout(c.close, 30000);
    const streams: Duplex[] = [];
    for (const ws of c.sockets.values()) {
      ws.off('message', early);
      // The first endpoint has its own early callback; remove just message listeners
      // before installing the bounded binary stream below.
      ws.removeAllListeners('message');
      send(ws, { version: 1, type: 'channel-ready' });
      let bytes = 0;
      ws.on('message', (data, binary) => {
        bytes += Buffer.isBuffer(data)
          ? data.length
          : data instanceof ArrayBuffer
            ? data.byteLength
            : data.reduce((sum, part) => sum + part.length, 0);
        if (!binary || bytes > 2 * 1024 * 1024 || ws.bufferedAmount > 262144) c.close();
      });
      const stream = createWebSocketStream(ws, { highWaterMark: 32768 });
      stream.on('error', c.close);
      streams.push(stream);
    }
    pipeline(streams[0]!, streams[1]!, () => c.close());
    pipeline(streams[1]!, streams[0]!, () => c.close());
  }

  private watch(socket: WebSocket, valid: () => Promise<boolean>): void {
    let checking = false;
    let alive = true;
    socket.on('pong', () => {
      alive = true;
    });
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void valid()
        .then((ok) => {
          if (!ok || !alive) socket.terminate();
          else {
            alive = false;
            socket.ping();
          }
        })
        .catch(() => socket.terminate())
        .finally(() => {
          checking = false;
        });
    }, 1000);
    timer.unref();
    socket.once('close', () => clearInterval(timer));
    socket.on('error', () => socket.terminate());
  }
  close(): void {
    this.closed = true;
    for (const c of this.channels.values()) c.close();
    for (const socket of this.controls.values()) socket.terminate();
    this.controls.clear();
    this.instances.clear();
    this.rates.clear();
  }
}

export interface PeerRelayConnection {
  baseUrl: string;
  instanceId: string;
  deviceId: string;
  /** Must re-read live connection/credential and verify issuer before returning a key. */
  credential(): Promise<string>;
}
/** One outbound control connection per explicitly enabled cloud instance. */
export class PeerRelayClient {
  private control: WebSocket | undefined;
  bootstrapSupported = false;
  private readonly sockets = new Set<WebSocket>();
  private readonly pending = new Map<
    string,
    { resolve(id: string): void; reject(error: Error): void }
  >();
  private closed = false;
  constructor(
    readonly connection: PeerRelayConnection,
    private readonly incoming: (
      sourceDeviceId: string,
      open: () => Promise<Duplex>,
      bootstrap?: PeerBootstrapTicket,
      controlOnly?: boolean
    ) => Promise<void>
  ) {}

  private openingSockets = 0;
  private readonly socketFailures = new WeakMap<WebSocket, PeerTrustError>();
  private async socket(path: string): Promise<WebSocket> {
    if (this.closed) throw new PeerTrustError('peer_relay_closed', 503);
    const url = new URL(this.connection.baseUrl);
    if (
      url.origin !== this.connection.baseUrl ||
      url.username ||
      url.password ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
    )
      throw new PeerTrustError('peer_relay_origin_invalid', 400);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = path;
    if (this.sockets.size + this.openingSockets >= 17)
      throw new PeerTrustError('peer_rate_limited', 429);
    this.openingSockets++;
    let key: string;
    try {
      key = await this.connection.credential();
      if (this.closed) throw new PeerTrustError('peer_relay_closed', 503);
    } finally {
      this.openingSockets--;
    }
    const socket = new WebSocket(
      url,
      [PEER_RELAY_CONNECTIVITY_PROTOCOL, PEER_RELAY_BOOTSTRAP_PROTOCOL, PEER_RELAY_PROTOCOL],
      {
        headers: { authorization: `Bearer ${key}` },
        maxPayload: 65536,
        handshakeTimeout: 5000,
        perMessageDeflate: false,
        followRedirects: false
      }
    );
    this.sockets.add(socket);
    socket.on('error', (error: Error & { code?: string }) => {
      if (/CERT|SELF_SIGNED|ISSUER|SIGNATURE|ALTNAME|UNKNOWN_CA/.test(error.code ?? ''))
        this.socketFailures.set(socket, new PeerTrustError('peer_tls_identity_failed', 403));
      socket.terminate();
    });
    socket.once('close', () => this.sockets.delete(socket));
    return socket;
  }

  controlSupported = false;
  stunServers: string[] = [];
  private fatalFailure: PeerTrustError | undefined;
  private failures = 0;
  private retryAt = 0;
  private starting: Promise<void> | undefined;
  start(): Promise<void> {
    if (this.fatalFailure) return Promise.reject(this.fatalFailure);
    if (!this.starting && this.control?.readyState !== WebSocket.OPEN && Date.now() < this.retryAt)
      return Promise.reject(new PeerTrustError('peer_relay_reconnecting', 503));
    return (this.starting ??= this.startOnce()
      .catch((error) => {
        if (error instanceof PeerTrustError && [400, 401, 403].includes(error.statusCode))
          this.fatalFailure = error;
        this.failures = Math.min(this.failures + 1, 6);
        this.retryAt =
          Date.now() + Math.min(30000, 500 * 2 ** this.failures) * (0.8 + Math.random() * 0.4);
        throw error;
      })
      .finally(() => {
        this.starting = undefined;
      }));
  }
  private async startOnce(): Promise<void> {
    if (this.control?.readyState === WebSocket.OPEN) return;
    const socket = await this.socket(PEER_RELAY_PATH);
    this.control = socket;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.terminate();
        reject(new Error('peer_relay_timeout'));
      }, 5000);
      socket.once('close', () => {
        clearTimeout(timeout);
        reject(
          this.socketFailures.get(socket) ?? new PeerTrustError('peer_relay_unavailable', 503)
        );
      });
      socket.once('message', (data) => {
        clearTimeout(timeout);
        try {
          const ready = readySchema.parse(decode(data));
          if (
            ready.instanceId !== this.connection.instanceId ||
            ready.deviceId !== this.connection.deviceId
          )
            throw new Error();
          this.bootstrapSupported =
            ready.bootstrap === true &&
            [PEER_RELAY_BOOTSTRAP_PROTOCOL, PEER_RELAY_CONNECTIVITY_PROTOCOL].includes(
              socket.protocol
            );
          this.controlSupported =
            ready.controlOnly === true && socket.protocol === PEER_RELAY_CONNECTIVITY_PROTOCOL;
          this.stunServers = this.controlSupported ? (ready.stunServers ?? []) : [];
          this.failures = 0;
          this.retryAt = 0;
          resolve();
        } catch {
          socket.terminate();
          reject(new PeerTrustError('peer_relay_identity_mismatch', 403));
        }
      });
    });
    socket.on('message', (data) => {
      try {
        const value = decode(data);
        const offer = offerSchema.safeParse(value);
        if (offer.success) {
          void this.incoming(
            offer.data.sourceDeviceId,
            () => this.openChannel(offer.data.channelId),
            offer.data.bootstrap,
            offer.data.controlOnly
          ).catch(() => undefined);
          return;
        }
        const opened = openedSchema.safeParse(value);
        if (opened.success) this.pending.get(opened.data.requestId)?.resolve(opened.data.channelId);
        else if (
          value &&
          typeof value === 'object' &&
          'requestId' in value &&
          typeof value.requestId === 'string'
        )
          this.pending.get(value.requestId)?.reject(new Error('peer_relay_unavailable'));
      } catch {
        socket.terminate();
      }
    });
    socket.once('close', () => {
      for (const pending of this.pending.values())
        pending.reject(
          this.socketFailures.get(socket) ?? new PeerTrustError('peer_relay_unavailable', 503)
        );
      this.pending.clear();
    });
  }

  private async openChannel(channelId: string): Promise<Duplex> {
    const socket = await this.socket(`${PEER_RELAY_PATH}/channel/${channelId}`);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.terminate();
        reject(new Error('peer_relay_timeout'));
      }, 5000);
      socket.once('close', () => {
        clearTimeout(timeout);
        reject(
          this.socketFailures.get(socket) ?? new PeerTrustError('peer_relay_unavailable', 503)
        );
      });
      socket.once('message', (data, binary) => {
        clearTimeout(timeout);
        try {
          const value = decode(data);
          if (
            binary ||
            JSON.stringify(value) !== JSON.stringify({ version: 1, type: 'channel-ready' })
          )
            throw new Error();
          resolve(createWebSocketStream(socket, { highWaterMark: 32768 }));
        } catch {
          socket.terminate();
          reject(new Error('peer_relay_invalid'));
        }
      });
    });
  }
  async connect(
    targetDeviceId: string,
    bootstrap?: PeerBootstrapTicket,
    controlOnly = false
  ): Promise<Duplex> {
    if (!isEntityId(targetDeviceId) || this.pending.size >= 8)
      throw new Error('peer_relay_invalid');
    await this.start();
    if (this.closed || this.pending.size >= 8) throw new PeerTrustError('peer_rate_limited', 429);
    if (controlOnly && !this.controlSupported)
      throw new PeerTrustError('peer_remote_upgrade_required', 409);
    if (bootstrap && !this.bootstrapSupported)
      throw new PeerTrustError('peer_remote_upgrade_required', 409);
    const requestId = newEntityId();
    const channelId = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('peer_relay_timeout'));
      }, 5000);
      const settle = () => {
        clearTimeout(timeout);
        this.pending.delete(requestId);
      };
      this.pending.set(requestId, {
        resolve: (id) => {
          settle();
          resolve(id);
        },
        reject: (error) => {
          settle();
          reject(error);
        }
      });
      send(this.control!, {
        version: 1,
        type: 'open',
        requestId,
        targetDeviceId,
        ...(bootstrap ? { bootstrap: bootstrapSchema.parse(bootstrap) } : {}),
        ...(controlOnly ? { controlOnly: true } : {})
      });
    });
    return this.openChannel(channelId);
  }
  close(): void {
    this.closed = true;
    for (const socket of this.sockets) socket.terminate();
  }
}
