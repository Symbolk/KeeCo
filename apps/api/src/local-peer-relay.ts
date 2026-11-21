import type { Duplex } from 'node:stream';
import {
  PeerRelayClient,
  resolvePeerStun,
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
import {
  peerConnectionReference,
  type PeerConnectionReference,
  PeerRemoteInviteSchema,
  PeerRemoteJoinSchema,
  PeerRemoteInvitationSchema,
  type PeerNetworkService
} from '@keeco/contracts';
import { encodeBase64Text } from '@keeco/contracts/base64';
import { readPeerCertificate, peerTlsRequest } from '@keeco/connections';
import { z } from 'zod';
import { Service, type Context, type Plugin } from '@keeco/cordis';

type ConnectivityDependencies = {
  peer: PeerConnectionsService;
  links: SqliteAccountConnections;
  credentials: OutboundCredentialPort;
};
const networkOfferSchema = z.strictObject({
  instanceId: z.uuidv7(),
  deviceId: z.uuidv7(),
  baseUrl: z.string().url().max(300),
  expiresAt: z.iso.datetime()
});

declare module '@keeco/cordis' {
  interface Context {
    peerConnectivity: PeerConnectivityHost;
  }
}
class PeerConnectivityHost extends Service {
  readonly transport: LocalPeerRelay;
  constructor(ctx: Context, dependencies: Omit<ConnectivityDependencies, 'peer'>) {
    super(ctx, 'peerConnectivity');
    this.transport = new LocalPeerRelay({ ...dependencies, peer: ctx.peerConnections.service });
    const detach = ctx.peerConnections.service.attachTransport(this.transport);
    ctx.effect(() => () => {
      detach();
      return this.transport.close();
    });
  }
}
export function createPeerConnectivityPlugin(
  dependencies: Omit<ConnectivityDependencies, 'peer'>
): Plugin.Object {
  return {
    name: 'keeco-peer-connectivity',
    inject: ['peerConnections'],
    async apply(ctx) {
      await new PeerConnectivityHost(ctx, dependencies).transport.refresh();
    }
  };
}

/** Device connection plugin lifecycle; original identity stores own consent and credentials. */
export class LocalPeerRelay implements PeerAlternateTransport {
  private readonly invitationSockets = new Set<Duplex>();
  private readonly resolvingConnections = new Map<string, number>();
  private readonly clients = new Map<string, { client: PeerRelayClient; signature: string }>();
  private readonly streams = new Set<{
    socket: Duplex;
    pairId: string;
    connectionId: string;
    remoteDeviceId: string;
    pending?: boolean;
    controlOnly?: boolean;
  }>();
  private readonly timer: ReturnType<typeof setInterval>;
  private refreshWork: Promise<void> | undefined;
  private closed = false;
  constructor(private readonly deps: ConnectivityDependencies) {
    this.timer = setInterval(() => {
      void this.refresh().catch(() => undefined);
    }, 1000);
    this.timer.unref();
  }
  private async facts() {
    const local = await this.deps.peer.trust.hostDevice();
    if (!local)
      return {
        pairs: [] as PeerPair[],
        links: [] as AccountConnection[],
        now: await this.deps.peer.trust.time()
      };
    return {
      pairs: await this.deps.peer.trust.pairsForOwner(local.ownerId),
      links: await this.deps.links.list(local.ownerId),
      now: await this.deps.peer.trust.time()
    };
  }
  refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return (this.refreshWork ??= this.refreshOnce().finally(() => {
      this.refreshWork = undefined;
    }));
  }
  /** Live TURN entries from connected v4 relay clients; memory only. */
  iceServers(): import('@keeco/connections').PeerRelayIceServer[] {
    const servers: import('@keeco/connections').PeerRelayIceServer[] = [];
    for (const entry of this.clients.values())
      for (const ice of entry.client.iceServers) {
        if (servers.some((existing) => existing.urls === ice.urls)) continue;
        servers.push(ice);
      }
    return servers;
  }
  private async refreshOnce() {
    const facts = await this.facts();
    const windows = await this.deps.peer.trust.remoteWindows();
    const routes = facts.pairs
      .filter((p) => p.state === 'paired' || this.revocationWindow(p, facts.now))
      .flatMap((pair) =>
        (pair.relayRoutes ?? [])
          .filter((r) => r.expiresAt > facts.now)
          .map((route) => ({ pair, route }))
      );
    for (const stream of this.streams) {
      if (
        !(
          stream.pending &&
          facts.pairs.some(
            (p) =>
              p.id === stream.pairId &&
              p.state === 'pending' &&
              p.expiresAt > facts.now &&
              p.remoteRoute &&
              p.remoteRoute.expiresAt > facts.now
          )
        ) &&
        !routes.some(
          (r) =>
            r.pair.id === stream.pairId &&
            (r.pair.state === 'paired' || stream.controlOnly) &&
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
        ((this.resolvingConnections.get(c.id) ?? 0) > 0 ||
          routes.some(
            (r) => r.route.connectionId === c.id && r.route.instanceId === c.instanceId
          ) ||
          windows.some((w) => w.connectionId === c.id && w.instanceId === c.instanceId) ||
          facts.pairs.some(
            (p) =>
              p.state === 'pending' &&
              p.expiresAt > facts.now &&
              p.remoteRoute?.connectionId === c.id &&
              p.remoteRoute.instanceId === c.instanceId
          ) ||
          facts.pairs.some(
            (p) =>
              p.state === 'paired' &&
              p.networkOffer?.connectionId === c.id &&
              p.networkOffer.instanceId === c.instanceId &&
              p.networkOffer.expiresAt > facts.now
          ))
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
                const live = (await this.deps.links.list(connection.ownerId)).find(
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
            async (sourceDeviceId, open, bootstrap, controlOnly) => {
              if (bootstrap) {
                const validWindow = async () => {
                  if (this.closed) return undefined;
                  const live = (await this.deps.links.list(connection.ownerId)).find(
                    (c) => c.id === connection.id
                  );
                  if (
                    live?.state !== 'connected' ||
                    live.instanceId !== connection.instanceId ||
                    live.baseUrl !== connection.baseUrl
                  )
                    return undefined;
                  const window = (await this.deps.peer.trust.remoteWindows()).find(
                    (w) =>
                      w.invitationId === bootstrap.invitationId &&
                      w.connectionId === connection.id &&
                      w.instanceId === connection.instanceId &&
                      w.ticketHash === this.deps.peer.trust.crypto.sha256Hex(bootstrap.ticket)
                  );
                  if (!window) return undefined;
                  if (window.consumedPairId) {
                    const pair = await this.deps.peer.trust.pair(window.consumedPairId);
                    if (
                      pair.remoteRoute?.remoteDeviceId !== sourceDeviceId ||
                      ['revoked', 'rejected'].includes(pair.state)
                    )
                      return undefined;
                  }
                  return window;
                };
                const window = await validWindow();
                if (!window) return;
                const socket = await open();
                await this.deps.peer.acceptBootstrap(socket, window, sourceDeviceId, async () =>
                  Boolean(await validWindow())
                );
                return;
              }
              const current = await this.facts();
              const pair = current.pairs.find(
                (p) =>
                  (p.state === 'paired' ||
                    (controlOnly && this.revocationWindow(p, current.now))) &&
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
              this.track(socket, pair.id, connection.id, sourceDeviceId, false, controlOnly);
              await this.deps.peer.acceptTransport(pair, socket, controlOnly ? 'control' : 'relay');
            }
          );
          entry = { client, signature: JSON.stringify(connection) };
          this.clients.set(connection.id, entry);
        }
        await entry.client.start();
      })
    );
  }
  private async service(token: string, connectionId: string) {
    const { ownerId } = await this.deps.peer.trust.session(token);
    const connection = (await this.deps.links.list(ownerId)).find((c) => c.id === connectionId);
    if (
      !connection ||
      connection.state !== 'connected' ||
      !connection.deviceId ||
      !connection.instanceId
    )
      throw new PeerTrustError('peer_remote_service_required', 409);
    await verifyConnectionInstance(connection);
    return { ...connection, deviceId: connection.deviceId, instanceId: connection.instanceId };
  }
  async resolveInvitation(
    token: string,
    reference: PeerConnectionReference,
    connectionId?: string
  ): Promise<unknown> {
    if (
      this.closed ||
      [...this.resolvingConnections.values()].reduce((sum, count) => sum + count, 0) >= 8
    )
      throw new PeerTrustError('peer_service_unavailable', 503);
    if (!reference.relay) throw new PeerTrustError('peer_invitation_invalid', 400);
    const { ownerId } = await this.deps.peer.trust.session(token);
    const candidate =
      connectionId ??
      (await this.deps.links.list(ownerId)).find(
        (c) => c.state === 'connected' && c.baseUrl === reference.endpoint
      )?.id;
    if (!candidate) throw new PeerTrustError('peer_remote_service_required', 409);
    const connection = await this.service(token, candidate);
    if (connection.baseUrl !== reference.endpoint)
      throw new PeerTrustError('peer_remote_service_mismatch', 409);
    const local = await this.deps.peer.ensureIdentity(token);
    const keys = await this.deps.peer.trust.key(local.deviceId);
    if (
      this.closed ||
      [...this.resolvingConnections.values()].reduce((sum, count) => sum + count, 0) >= 8
    )
      throw new PeerTrustError('peer_service_unavailable', 503);
    this.resolvingConnections.set(
      connection.id,
      (this.resolvingConnections.get(connection.id) ?? 0) + 1
    );
    let socket: Duplex | undefined;
    try {
      // A pre-existing refresh may have read its route set before this preview started.
      await this.refresh();
      await this.refresh();
      const client = this.clients.get(connection.id)?.client;
      if (!client) throw new PeerTrustError('peer_relay_unavailable', 503);
      await client.start();
      if (!client.bootstrapSupported) throw new PeerTrustError('peer_remote_upgrade_required', 409);
      socket = await client.connect(reference.relay.deviceId, {
        invitationId: reference.relay.invitationId,
        ticket: reference.relay.ticket
      });
      if (this.closed) throw new PeerTrustError('peer_service_closed', 503);
      this.invitationSockets.add(socket);
      const value = PeerRemoteInvitationSchema.parse(
        await peerTlsRequest({
          endpoint: 'https://127.0.0.1:1',
          socket,
          certificate: local.certificate,
          privateKey: keys.privateKey,
          peerFingerprint: reference.fingerprint,
          path: '/v1/pair/invitation',
          body: { secret: reference.secret, ticket: reference.relay.ticket }
        })
      );
      const live = await this.service(token, candidate);
      if (
        live.instanceId !== connection.instanceId ||
        value.relay.instanceId !== live.instanceId ||
        value.relay.baseUrl !== live.baseUrl
      )
        throw new PeerTrustError('peer_remote_service_mismatch', 409);
      return value;
    } finally {
      if (socket) {
        this.invitationSockets.delete(socket);
        socket.destroy();
      }
      const count = (this.resolvingConnections.get(connection.id) ?? 1) - 1;
      if (count) this.resolvingConnections.set(connection.id, count);
      else this.resolvingConnections.delete(connection.id);
      await this.refresh();
    }
  }

  async command(token: string, action: string, input: unknown): Promise<unknown> {
    if (this.closed) throw new PeerTrustError('peer_service_closed', 503);
    const { ownerId } = await this.deps.peer.trust.session(token);
    if (action === 'remote-configure') {
      const parsed = z
        .strictObject({
          pairingId: z.uuidv7(),
          connectionId: z.uuidv7().nullable(),
          ttlSeconds: z.number().int().min(60).max(86400),
          mode: z.enum(['direct-preferred', 'relay-only']).default('relay-only')
        })
        .safeParse(input);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      const request = parsed.data;
      if (!request.connectionId) {
        await this.deps.peer.trust.configureNetworkOffer(token, request.pairingId, null);
        await this.refresh();
        return { saved: true, ready: false };
      }
      const connection = await this.service(token, request.connectionId);
      const offer = {
        connectionId: connection.id,
        instanceId: connection.instanceId,
        deviceId: connection.deviceId,
        baseUrl: connection.baseUrl,
        expiresAt: new Date(
          Date.parse(await this.deps.peer.trust.time()) + request.ttlSeconds * 1000
        ).toISOString()
      };
      let policy: {
        mode: 'direct-preferred' | 'relay-only';
        interfaceName?: string;
        stun?: [string, number];
      } = { mode: request.mode };
      if (request.mode === 'direct-preferred') {
        const interfaceName = this.deps.peer.directInterface();
        // Learn the operator's service only over the original authenticated connection.
        // Starting a control socket is covered by the already approved connection service.
        const existing = this.clients.get(connection.id)?.client;
        const current =
          existing ??
          new PeerRelayClient(
            {
              baseUrl: connection.baseUrl,
              instanceId: connection.instanceId,
              deviceId: connection.deviceId,
              credential: async () => {
                const proof = await this.deps.credentials.outboundCredentialOf(
                  connection.targetScope
                );
                if (proof?.kind !== 'ok')
                  throw new PeerTrustError('peer_relay_credential_unavailable');
                return proof.deviceKey;
              }
            },
            async () => {}
          );
        let server: string | undefined;
        try {
          await current.start();
          if (!current.controlSupported)
            throw new PeerTrustError('peer_remote_upgrade_required', 409);
          server = current.stunServers[0];
        } finally {
          if (!existing) current.close();
        }
        const stun = server
          ? ([...(await resolvePeerStun(server))] as [string, number])
          : undefined;
        // TURN credentials are never persisted with the offer; the live policy
        // resolves them again from the relay control channel via iceServers().
        policy = { mode: request.mode, interfaceName, ...(stun ? { stun } : {}) };
      }
      await this.deps.peer.trust.configureNetworkOffer(token, request.pairingId, offer, policy);
      await this.refresh();
      const pair = await this.deps.peer.trust.owned(token, request.pairingId);
      const { connectionId: _connectionId, ...wire } = offer;
      let result: unknown;
      try {
        result = await this.deps.peer.call(pair, '/v1/transports/network', {
          version: 1,
          pairingId: pair.id,
          offer: wire
        });
      } catch (error) {
        if (
          error instanceof PeerTrustError &&
          [
            'peer_tls_connection_failed',
            'peer_transport_unavailable',
            'peer_relay_unavailable',
            'peer_endpoint_unavailable',
            'peer_endpoint_outside_interface'
          ].includes(error.code)
        )
          return { saved: true, ready: false };
        throw error;
      }
      const response = z.strictObject({ offer: networkOfferSchema.nullable() }).safeParse(result);
      if (!response.success) throw new PeerTrustError('peer_response_invalid', 502);
      if (response.data.offer)
        await this.deps.peer.trust.acceptNetworkOffer(pair.id, response.data.offer);
      await this.refresh();
      return {
        saved: true,
        ready: Boolean((await this.deps.peer.trust.pair(pair.id)).relayRoutes?.length)
      };
    }
    if (action === 'remote-services') {
      if (!z.strictObject({}).safeParse(input).success)
        throw new PeerTrustError('peer_request_invalid', 400);
      const services: PeerNetworkService[] = (await this.deps.links.list(ownerId))
        .filter((c) => c.state === 'connected' && c.instanceId && c.deviceId)
        .map((c) => ({
          id: c.id,
          name: new URL(c.baseUrl).host,
          baseUrl: c.baseUrl,
          instanceId: c.instanceId!
        }));
      return { services };
    }
    if (action === 'remote-invite') {
      const parsed = PeerRemoteInviteSchema.safeParse(input);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      const connection = await this.service(token, parsed.data.connectionId);
      await this.deps.peer.ensureIdentity(token, parsed.data.label);
      const invitation = await this.deps.peer.trust.inviteRemote(
        token,
        {
          connectionId: connection.id,
          instanceId: connection.instanceId,
          deviceId: connection.deviceId,
          baseUrl: connection.baseUrl
        },
        parsed.data.ttlSeconds
      );
      await this.refresh();
      const client = this.clients.get(connection.id)?.client;
      if (!client) throw new PeerTrustError('peer_relay_unavailable', 503);
      try {
        await client.start();
        if (!client.bootstrapSupported)
          throw new PeerTrustError('peer_remote_upgrade_required', 409);
      } catch (error) {
        await this.deps.peer.trust.cancelInvites(token);
        if (error instanceof PeerTrustError) throw error;
        throw new PeerTrustError('peer_relay_unavailable', 503);
      }
      return {
        qrCode: peerConnectionReference({
          endpoint: invitation.relay.baseUrl,
          fingerprint: readPeerCertificate(invitation.certificate).fingerprint,
          secret: invitation.secret,
          relay: {
            invitationId: invitation.invitationId,
            deviceId: invitation.relay.deviceId,
            ticket: invitation.relay.ticket
          }
        }),
        code: encodeBase64Text(new TextEncoder().encode(JSON.stringify(invitation)))
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, ''),
        expiresAt: invitation.expiresAt
      };
    }
    if (action === 'remote-join') {
      const parsed = PeerRemoteJoinSchema.safeParse(input);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      const value = await this.deps.peer.resolveInvitationCode(
        token,
        parsed.data.code,
        parsed.data.connectionId
      );
      const decoded = PeerRemoteInvitationSchema.safeParse(value);
      if (!decoded.success) throw new PeerTrustError('peer_invitation_invalid', 400);
      const invitation = decoded.data;
      const peer = readPeerCertificate(invitation.certificate);
      if (peer.deviceId !== invitation.deviceId)
        throw new PeerTrustError('peer_certificate_mismatch');
      const connection = await this.service(token, parsed.data.connectionId);
      if (
        connection.instanceId !== invitation.relay.instanceId ||
        connection.baseUrl !== invitation.relay.baseUrl
      )
        throw new PeerTrustError('peer_remote_service_mismatch', 409);
      await this.deps.peer.ensureIdentity(token);
      const now = await this.deps.peer.trust.time();
      const pair = await this.deps.peer.trust.begin(token, invitation, peer, null, {
        connectionId: connection.id,
        instanceId: connection.instanceId,
        baseUrl: connection.baseUrl,
        remoteDeviceId: invitation.relay.deviceId,
        expiresAt: new Date(Date.parse(now) + parsed.data.ttlSeconds * 1000).toISOString()
      });
      await this.refresh();
      await this.deps.peer.sync(token, pair.id);
      return { pairingId: pair.id };
    }
    throw new PeerTrustError('peer_operation_unavailable', 404);
  }
  async exchange(pair: PeerPair, input: unknown) {
    const parsed = networkOfferSchema.safeParse(input);
    if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
    const local = (await this.deps.peer.trust.pair(pair.id)).networkOffer;
    if (!local || local.expiresAt <= (await this.deps.peer.trust.time())) return { offer: null };
    const device = await this.deps.peer.trust.hostDevice();
    if (!device) return { offer: null };
    const link = (await this.deps.links.list(device.ownerId)).find(
      (c) =>
        c.id === local.connectionId &&
        c.instanceId === local.instanceId &&
        c.deviceId === local.deviceId &&
        c.baseUrl === local.baseUrl &&
        c.state === 'connected'
    );
    if (
      !link ||
      local.instanceId !== parsed.data.instanceId ||
      local.baseUrl !== parsed.data.baseUrl
    )
      return { offer: null };
    await this.deps.peer.trust.acceptNetworkOffer(pair.id, parsed.data);
    await this.refresh();
    const { connectionId: _connectionId, ...wire } = local;
    return { offer: wire };
  }
  async connectPending(pair: PeerPair): Promise<Duplex> {
    await this.refresh();
    const current = await this.deps.peer.trust.pair(pair.id);
    const route = current.remoteRoute;
    const retry = await this.deps.peer.trust.invitationForRetry(current);
    const now = await this.deps.peer.trust.time();
    if (
      current.state !== 'pending' ||
      !route ||
      route.expiresAt <= now ||
      retry?.invitation.version !== 2 ||
      retry.invitation.expiresAt <= now
    )
      throw new PeerTrustError('peer_invitation_expired', 410);
    const entry = this.clients.get(route.connectionId);
    if (
      !entry ||
      entry.client.connection.instanceId !== route.instanceId ||
      entry.client.connection.baseUrl !== route.baseUrl
    )
      throw new PeerTrustError('peer_relay_unavailable', 503);
    const socket = await entry.client.connect(route.remoteDeviceId, {
      invitationId: retry.invitation.invitationId,
      ticket: retry.invitation.relay.ticket
    });
    this.track(socket, pair.id, route.connectionId, route.remoteDeviceId, true);
    return socket;
  }
  private track(
    socket: Duplex,
    pairId: string,
    connectionId: string,
    remoteDeviceId: string,
    pending = false,
    controlOnly = false
  ) {
    const tracked = { socket, pairId, connectionId, remoteDeviceId, pending, controlOnly };
    this.streams.add(tracked);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => this.streams.delete(tracked));
    if (this.closed) socket.destroy();
  }
  private revocationWindow(pair: PeerPair, now: string): boolean {
    return (
      pair.state === 'revoked' &&
      !!pair.updatedAt &&
      Date.parse(pair.updatedAt) + 600000 > Date.parse(now)
    );
  }
  async connect(pair: PeerPair, controlOnly = false): Promise<Duplex> {
    await this.refresh();
    const facts = await this.facts();
    const live = facts.pairs.find(
      (p) =>
        p.id === pair.id &&
        (p.state === 'paired' || (controlOnly && this.revocationWindow(p, facts.now)))
    );
    for (const route of live?.relayRoutes ?? []) {
      if (route.expiresAt <= facts.now) continue;
      const entry = this.clients.get(route.connectionId);
      if (!entry || entry.client.connection.instanceId !== route.instanceId) continue;
      try {
        const socket = await entry.client.connect(route.remoteDeviceId, undefined, controlOnly);
        this.track(socket, pair.id, route.connectionId, route.remoteDeviceId, false, controlOnly);
        return socket;
      } catch (error) {
        if (error instanceof PeerTrustError && error.statusCode !== 503) throw error;
        /* Try only another explicitly approved relay to the same paired device. */
      }
    }
    throw new PeerTrustError('peer_relay_unavailable', 503);
  }
  async close(): Promise<void> {
    this.closed = true;
    for (const socket of this.invitationSockets) socket.destroy();
    clearInterval(this.timer);
    for (const entry of this.clients.values()) entry.client.close();
    await this.refreshWork;
    for (const entry of this.clients.values()) entry.client.close();
    for (const stream of this.streams) stream.socket.destroy();
    this.clients.clear();
  }
}
