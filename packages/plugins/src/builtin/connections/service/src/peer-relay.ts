import { pipeline, type Duplex } from 'node:stream';
import { WebSocket, createWebSocketStream } from 'ws';
import { z } from 'zod';
import { isEntityId, newEntityId } from '@keeco/ids';
import { PeerTrustError } from '@keeco/identity';

export const PEER_RELAY_PROTOCOL = 'keeco.device-relay.v1';
export const PEER_RELAY_PATH = '/api/v1/device-relay';
const id = z.string().refine(isEntityId);
const openSchema = z
  .object({ version: z.literal(1), type: z.literal('open'), requestId: id, targetDeviceId: id })
  .strict();
const offerSchema = z
  .object({ version: z.literal(1), type: z.literal('offer'), channelId: id, sourceDeviceId: id })
  .strict();
const openedSchema = z
  .object({ version: z.literal(1), type: z.literal('opened'), requestId: id, channelId: id })
  .strict();
const readySchema = z
  .object({ version: z.literal(1), type: z.literal('ready'), deviceId: id, instanceId: id })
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
  private readonly channels = new Map<string, Channel>();
  private readonly rates = new Map<string, { start: number; count: number }>();
  private closed = false;

  control(socket: WebSocket, principal: RelayPrincipal, valid: () => Promise<boolean>): void {
    if (this.closed || this.controls.has(principal.deviceId) || this.controls.size >= 256) {
      socket.close(1008, 'relay_unavailable');
      return;
    }
    this.controls.set(principal.deviceId, socket);
    this.watch(socket, valid);
    send(socket, { version: 1, type: 'ready', ...principal });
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
        if (!target || input.targetDeviceId === principal.deviceId) {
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
        send(target, { version: 1, type: 'offer', channelId, sourceDeviceId: principal.deviceId });
        send(socket, { version: 1, type: 'opened', requestId: input.requestId, channelId });
      })().catch(() => socket.close(1008, 'relay_rejected'));
    });
    socket.once('close', () => {
      if (this.controls.get(principal.deviceId) === socket)
        this.controls.delete(principal.deviceId);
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
      open: () => Promise<Duplex>
    ) => Promise<void>
  ) {}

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
      throw new Error('peer_relay_origin_invalid');
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = path;
    const key = await this.connection.credential();
    const socket = new WebSocket(url, PEER_RELAY_PROTOCOL, {
      headers: { authorization: `Bearer ${key}` },
      maxPayload: 65536,
      handshakeTimeout: 5000,
      perMessageDeflate: false,
      followRedirects: false
    });
    this.sockets.add(socket);
    socket.on('error', () => socket.terminate());
    socket.once('close', () => this.sockets.delete(socket));
    return socket;
  }

  private starting: Promise<void> | undefined;
  start(): Promise<void> {
    return (this.starting ??= this.startOnce().finally(() => {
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
        reject(new Error('peer_relay_closed'));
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
          resolve();
        } catch {
          socket.terminate();
          reject(new Error('peer_relay_identity_mismatch'));
        }
      });
    });
    socket.on('message', (data) => {
      try {
        const value = decode(data);
        const offer = offerSchema.safeParse(value);
        if (offer.success) {
          void this.incoming(offer.data.sourceDeviceId, () =>
            this.openChannel(offer.data.channelId)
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
      for (const pending of this.pending.values()) pending.reject(new Error('peer_relay_closed'));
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
        reject(new Error('peer_relay_closed'));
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
  async connect(targetDeviceId: string): Promise<Duplex> {
    if (!isEntityId(targetDeviceId) || this.pending.size >= 8)
      throw new Error('peer_relay_invalid');
    await this.start();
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
      send(this.control!, { version: 1, type: 'open', requestId, targetDeviceId });
    });
    return this.openChannel(channelId);
  }
  close(): void {
    this.closed = true;
    for (const socket of this.sockets) socket.terminate();
  }
}
