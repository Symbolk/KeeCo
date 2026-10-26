import type { Duplex } from 'node:stream';
import {
  PeerRelayClient,
  type PeerConnectionsService,
  type PeerAlternateTransport
} from '@keeco/connections';
import {
  PeerTrustError,
  type AccountConnection,
  type OutboundCredentialPort,
  type PeerPair,
  type SqliteAccountConnections
} from '@keeco/identity';
import { verifyConnectionInstance } from '@keeco/execution-plane/portable';

/** Device connection plugin lifecycle; original identity stores own consent and credentials. */
export class LocalPeerRelay implements PeerAlternateTransport {
  private readonly clients = new Map<string, { client: PeerRelayClient; signature: string }>();
  private readonly streams = new Set<{
    socket: Duplex;
    pairId: string;
    connectionId: string;
    remoteDeviceId: string;
  }>();
  private readonly timer: ReturnType<typeof setInterval>;
  private refreshWork: Promise<void> | undefined;
  private closed = false;
  constructor(
    private readonly deps: {
      peer: PeerConnectionsService;
      links: SqliteAccountConnections;
      credentials: OutboundCredentialPort;
    }
  ) {
    this.timer = setInterval(() => {
      void this.refresh().catch(() => undefined);
    }, 1000);
    this.timer.unref();
  }
  private async facts() {
    const local = await this.deps.peer.trust.configured();
    if (!local)
      return {
        pairs: [] as PeerPair[],
        links: [] as AccountConnection[],
        now: await this.deps.peer.trust.time()
      };
    return {
      pairs: await this.deps.peer.trust.pairsForAccount(local.device.accountId),
      links: await this.deps.links.list(local.device.accountId),
      now: await this.deps.peer.trust.time()
    };
  }
  refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return (this.refreshWork ??= this.refreshOnce().finally(() => {
      this.refreshWork = undefined;
    }));
  }
  private async refreshOnce() {
    const facts = await this.facts();
    const routes = facts.pairs
      .filter((p) => p.state === 'paired')
      .flatMap((pair) =>
        (pair.relayRoutes ?? [])
          .filter((r) => r.expiresAt > facts.now)
          .map((route) => ({ pair, route }))
      );
    for (const stream of this.streams) {
      if (
        !routes.some(
          (r) =>
            r.pair.id === stream.pairId &&
            r.route.connectionId === stream.connectionId &&
            r.route.remoteDeviceId === stream.remoteDeviceId
        )
      )
        stream.socket.destroy();
    }
    const enabled = facts.links.filter(
      (c) =>
        c.state === 'connected' &&
        c.instanceId &&
        c.deviceId &&
        routes.some((r) => r.route.connectionId === c.id && r.route.instanceId === c.instanceId)
    );
    for (const [id, entry] of this.clients) {
      if (!enabled.some((c) => c.id === id && JSON.stringify(c) === entry.signature)) {
        entry.client.close();
        this.clients.delete(id);
      }
    }
    await Promise.allSettled(
      enabled.map(async (connection) => {
        let entry = this.clients.get(connection.id);
        if (!entry) {
          const client = new PeerRelayClient(
            {
              baseUrl: connection.baseUrl,
              instanceId: connection.instanceId!,
              deviceId: connection.deviceId!,
              credential: async () => {
                const live = (await this.deps.links.list(connection.localAccountId)).find(
                  (c) => c.id === connection.id
                );
                if (
                  !live ||
                  live.state !== 'connected' ||
                  live.instanceId !== connection.instanceId ||
                  live.deviceId !== connection.deviceId
                )
                  throw new PeerTrustError('peer_relay_revoked');
                await verifyConnectionInstance(live);
                const proof = await this.deps.credentials.outboundCredentialOf(live.targetScope);
                if (proof?.kind !== 'ok')
                  throw new PeerTrustError('peer_relay_credential_unavailable');
                return proof.deviceKey;
              }
            },
            async (sourceDeviceId, open) => {
              const current = await this.facts();
              const pair = current.pairs.find(
                (p) =>
                  p.state === 'paired' &&
                  p.relayRoutes?.some(
                    (r) =>
                      r.connectionId === connection.id &&
                      r.instanceId === connection.instanceId &&
                      r.remoteDeviceId === sourceDeviceId &&
                      r.expiresAt > current.now
                  )
              );
              if (!pair) return;
              const socket = await open();
              this.track(socket, pair.id, connection.id, sourceDeviceId);
              await this.deps.peer.acceptTransport(pair, socket);
            }
          );
          entry = { client, signature: JSON.stringify(connection) };
          this.clients.set(connection.id, entry);
        }
        await entry.client.start();
      })
    );
  }
  private track(socket: Duplex, pairId: string, connectionId: string, remoteDeviceId: string) {
    const tracked = { socket, pairId, connectionId, remoteDeviceId };
    this.streams.add(tracked);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => this.streams.delete(tracked));
    if (this.closed) socket.destroy();
  }
  async connect(pair: PeerPair): Promise<Duplex> {
    await this.refresh();
    const facts = await this.facts();
    const live = facts.pairs.find((p) => p.id === pair.id && p.state === 'paired');
    for (const route of live?.relayRoutes ?? []) {
      if (route.expiresAt <= facts.now) continue;
      const entry = this.clients.get(route.connectionId);
      if (!entry || entry.client.connection.instanceId !== route.instanceId) continue;
      try {
        const socket = await entry.client.connect(route.remoteDeviceId);
        this.track(socket, pair.id, route.connectionId, route.remoteDeviceId);
        return socket;
      } catch {
        /* Try only another explicitly approved relay to the same paired device. */
      }
    }
    throw new PeerTrustError('peer_relay_unavailable', 503);
  }
  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    for (const entry of this.clients.values()) entry.client.close();
    await this.refreshWork;
    for (const entry of this.clients.values()) entry.client.close();
    for (const stream of this.streams) stream.socket.destroy();
    this.clients.clear();
  }
}
