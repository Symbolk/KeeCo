import { selectPeerNetwork } from './peer-network-selection.js';
import type { DeviceDiscoveryService } from './device-discovery.js';
import type { PeerWebRtc } from './peer-webrtc.js';
import { encodeBase64Text, decodeBase64Text } from '@keeco/contracts/base64';
import { decodeUtf8Bytes } from '@keeco/contracts/utf8';
import type { Duplex } from 'node:stream';
import { isEntityId } from '@keeco/ids';
import { z } from 'zod';
import {
  PeerHelloSchema,
  PeerGrantQuerySchema,
  PeerHelloRequestSchema,
  PeerInvitationSchema,
  PeerPairRequestSchema,
  PeerPairRefSchema,
  PeerPairReceiptSchema,
  PeerCredentialRequestSchema,
  PeerResourceRequestSchema,
  PeerConfigureSchema,
  PeerPrepareSchema,
  PeerJoinSchema,
  PeerLocalRefSchema,
  PeerDecisionSchema,
  PeerGrantSchema,
  PeerGrantRevokeSchema,
  PeerGrantViewSchema,
  PeerCredentialSchema,
  PeerStatusResourceSchema,
  type HostNetworkAddress,
  type PeerConnectionsStatus
} from '@keeco/contracts';
import {
  PeerTrustError,
  SqlitePeerAuthorizationStore,
  type SqlitePeerTrustStore,
  type LocalPeerDevice,
  type PeerListenerSettings,
  type PeerCertificate,
  type PeerPair,
  type PeerGrant
} from '@keeco/identity/portable';
import type { HostNetworkPort } from './host-network.js';
import type { PeerTlsListener } from './peer-tls.js';

/** Native hosts implement transport/OS facilities. Trust and authorization remain in this owner. */
export interface PeerPlatform {
  sessionResponseBytes?: number;
  generateCertificate: typeof import('./peer-tls.js').generatePeerCertificate;
  readCertificate: typeof import('./peer-tls.js').readPeerCertificate;
  endpoint: typeof import('./peer-tls.js').peerEndpoint;
  request: typeof import('./peer-tls.js').peerTlsRequest;
  listen: typeof import('./peer-tls.js').openPeerTlsListener;
  containsAddress(cidr: string, address: string): boolean;
  webRtc?(address: () => string | null): Pick<PeerWebRtc, 'connect' | 'answer' | 'close'>;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new PeerTrustError('peer_request_invalid', 400);
  return result.data;
}

export interface PeerAdvertisementPort {
  start(
    address: string,
    port: number,
    unavailable?: () => void
  ): Promise<{ close(): Promise<void> }>;
}

export interface PeerFilePort {
  validateScope(token: string, scope: { projectId: string; pathPrefix: string }): Promise<void>;
  local(token: string, action: string, input: unknown): Promise<unknown>;
  remote(
    deviceId: string,
    peer: PeerCertificate,
    path: string,
    body: unknown,
    token: string | null
  ): Promise<unknown>;
  close(): Promise<void>;
}

export interface PeerSyncPort {
  resources(token: string, resourceKind: string, cursor?: string | null): Promise<unknown>;
  validateScope(token: string, scope: NonNullable<PeerGrant['sync']>): Promise<void>;
  remote(
    deviceId: string,
    peer: PeerCertificate,
    path: string,
    body: unknown,
    token: string | null
  ): Promise<unknown>;
}

export interface PeerSessionPort extends PeerTaskPort {
  validateScope(token: string, scope: NonNullable<PeerGrant['session']>): Promise<void>;
  local(token: string, action: string, input: unknown): Promise<unknown>;
}

export interface PeerHandoffPort extends PeerTaskPort {
  validateScope(token: string, scope: NonNullable<PeerGrant['handoff']>): Promise<void>;
}

export interface PeerTaskPort {
  readonly continuationAvailable?: boolean;
  remote(
    deviceId: string,
    peer: PeerCertificate,
    path: string,
    body: unknown,
    token: string | null
  ): Promise<unknown>;
}

export interface PeerAlternateTransport {
  connect(pair: PeerPair): Promise<Duplex>;
  refresh(): Promise<void>;
  close(): Promise<void>;
}
export class PeerConnectionsCore {
  private readonly webRtc: Pick<PeerWebRtc, 'connect' | 'answer' | 'close'> | undefined;

  authorityNodeId(): string | null {
    return this.configured?.device.deviceId ?? null;
  }
  private alternate: PeerAlternateTransport | undefined;
  private readonly relayListeners = new Map<string, PeerTlsListener>();
  private readonly relayOpening = new Map<string, Promise<PeerTlsListener>>();
  attachTransport(transport: PeerAlternateTransport) {
    if (this.alternate) throw new Error('peer_transport_already_attached');
    this.alternate = transport;
  }
  private readonly rtcStreams = new Set<Duplex>();
  async acceptTransport(
    pair: PeerPair,
    socket: Duplex,
    route: 'relay' | 'webrtc' = 'relay'
  ): Promise<void> {
    const current = await this.trust.pair(pair.id);
    if (
      current.state !== 'paired' ||
      (route === 'webrtc' &&
        (!current.webRtcExpiresAt || current.webRtcExpiresAt <= (await this.trust.time())))
    ) {
      socket.destroy();
      return;
    }
    if (route === 'webrtc') {
      this.rtcStreams.add(socket);
      const timer = setInterval(() => {
        void this.trust
          .pair(pair.id)
          .then(async (live) => {
            if (
              live.state !== 'paired' ||
              !live.webRtcExpiresAt ||
              live.webRtcExpiresAt <= (await this.trust.time())
            )
              socket.destroy();
          })
          .catch(() => socket.destroy());
      }, 1000);
      timer.unref?.();
      socket.once('close', () => {
        clearInterval(timer);
        this.rtcStreams.delete(socket);
      });
    }
    const keys = await this.trust.key(current.localDeviceId);
    const listenerKey = `${route}:${current.id}`;
    let opening = this.relayOpening.get(listenerKey);
    if (!opening) {
      opening = this.platform.listen({
        device: keys.device,
        privateKey: keys.privateKey,
        address: '127.0.0.1',
        port: 0,
        handle: async (path, body, peer, remote, token) => {
          // Relay cannot establish trust or change a discovered endpoint.
          if (path === '/v1/pair/request') throw new PeerTrustError('peer_relay_pairing_forbidden');
          await this.trust.proof(current.localDeviceId, peer, current.id);
          if (route === 'webrtc') {
            const live = await this.trust.pair(current.id);
            if (!live.webRtcExpiresAt || live.webRtcExpiresAt <= (await this.trust.time()))
              throw new PeerTrustError('peer_webrtc_not_approved');
          }
          return this.handle(current.localDeviceId, path, body, peer, remote, token);
        }
      });
      this.relayOpening.set(listenerKey, opening);
    }
    try {
      const listener = await opening;
      if (this.closed) {
        await listener.close();
        socket.destroy();
        return;
      }
      this.relayListeners.set(listenerKey, listener);
      listener.accept(socket);
    } catch (error) {
      this.relayOpening.delete(listenerKey);
      socket.destroy();
      throw error;
    }
  }

  private sessionAccess: PeerSessionPort | undefined;
  attachSessions(port: PeerSessionPort) {
    if (this.sessionAccess) throw new Error('peer_sessions_already_attached');
    this.sessionAccess = port;
    return () => { if (this.sessionAccess === port) this.sessionAccess = undefined; };
  }
  private handoffResources: PeerHandoffPort | undefined;
  attachHandoff(port: PeerHandoffPort) {
    if (this.handoffResources) throw new Error('peer_handoff_already_attached');
    this.handoffResources = port;
    return () => {
      if (this.handoffResources === port) this.handoffResources = undefined;
    };
  }
  private syncResources: PeerSyncPort | undefined;
  attachSync(port: PeerSyncPort) {
    this.syncResources = port;
    return () => {
      if (this.syncResources === port) this.syncResources = undefined;
    };
  }
  private tasks: PeerTaskPort | undefined;
  attachTasks(tasks: PeerTaskPort) {
    if (this.tasks) throw new Error('peer_tasks_already_attached');
    this.tasks = tasks;
    return () => {
      if (this.tasks === tasks) this.tasks = undefined;
    };
  }
  private files: PeerFilePort | undefined;
  attachFiles(files: PeerFilePort) {
    this.files = files;
    return () => {
      if (this.files === files) this.files = undefined;
    };
  }
  readonly authorization: SqlitePeerAuthorizationStore;
  private listener: PeerTlsListener | undefined;
  private advertisement: { close(): Promise<void> } | undefined;
  private configured: { device: LocalPeerDevice; settings: PeerListenerSettings } | null = null;
  private error: string | null = null;
  private monitor: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly commands = new Set<Promise<unknown>>();
  private readonly peerLimits = new Map<string, { requestBytes: number; responseBytes: number; sessionResponseBytes?: number | undefined }>();

  constructor(
    private readonly platform: PeerPlatform,
    readonly trust: SqlitePeerTrustStore,
    private readonly network: HostNetworkPort,
    private readonly publisher?: PeerAdvertisementPort,
    private readonly discovery?: Pick<DeviceDiscoveryService, 'scan'>
  ) {
    this.authorization = new SqlitePeerAuthorizationStore(trust);
    this.webRtc = platform.webRtc?.(() => {
      const settings = this.configured?.settings;
      if (!settings?.enabled) return null;
      return this.network
        .addresses()
        .some(
          (a) =>
            a.interfaceName === settings.interfaceName &&
            a.address === settings.address &&
            a.family === 'IPv4'
        )
        ? settings.address
        : null;
    });
  }

  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private selected(settings: PeerListenerSettings): HostNetworkAddress {
    const address = this.network
      .addresses()
      .find(
        (a) =>
          a.interfaceName === settings.interfaceName &&
          a.address === settings.address &&
          a.family === 'IPv4' &&
          !a.internal &&
          a.cidr
      );
    if (!address) throw new PeerTrustError('peer_interface_unavailable', 503);
    return address;
  }

  private destination(endpoint: string) {
    if (!this.configured?.settings.enabled || !this.listener)
      throw new PeerTrustError('peer_listener_required', 409);
    const selected = this.selected(this.configured.settings);
    const target = this.platform.endpoint(endpoint);
    if (!this.platform.containsAddress(selected.cidr!, target.hostname))
      throw new PeerTrustError('peer_endpoint_outside_interface');
    return selected.address;
  }

  async restore() {
    await this.serialized(async () => {
      if (this.closed) return;
      this.configured = await this.trust.configured();
      if (this.configured?.settings.enabled) {
        try {
          await this.listen();
        } catch (error) {
          this.error = error instanceof PeerTrustError ? error.code : 'peer_listener_unavailable';
        }
        this.watchInterface();
      }
    });
  }

  private async stop(keepMonitor = false) {
    if (!keepMonitor && this.monitor) clearInterval(this.monitor);
    if (!keepMonitor) this.monitor = undefined;
    const ad = this.advertisement;
    this.advertisement = undefined;
    const listener = this.listener;
    this.listener = undefined;
    this.peerLimits.clear();
    await ad?.close();
    await listener?.close();
  }

  private async listen() {
    const configured = this.configured;
    if (!configured) throw new PeerTrustError('peer_listener_required', 409);
    this.selected(configured.settings);
    const keys = await this.trust.key(configured.device.deviceId);
    this.platform.readCertificate(keys.device.certificate);
    this.listener = await this.platform.listen({
      device: keys.device,
      privateKey: keys.privateKey,
      address: configured.settings.address,
      port: configured.settings.port,
      handle: (path, body, peer, remote, token) =>
        this.handle(keys.device.deviceId, path, body, peer, remote, token)
    });
    this.configured = {
      ...configured,
      settings: { ...configured.settings, port: this.listener.port }
    };
    this.error = null;
    if (this.publisher) {
      try {
        this.advertisement = await this.publisher.start(
          configured.settings.address,
          this.listener.port,
          () => {
            this.error = 'peer_discovery_unavailable';
          }
        );
      } catch {
        this.error = 'peer_discovery_unavailable';
      }
    }
    this.watchInterface();
  }

  private watchInterface() {
    if (this.monitor || this.closed || !this.configured?.settings.enabled) return;
    let checking = false;
    this.monitor = setInterval(() => {
      if (checking) return;
      checking = true;
      void this.serialized(async () => {
        if (this.closed || !this.configured?.settings.enabled) return;
        const settings = this.configured.settings;
        const addresses = this.network
          .addresses()
          .filter(
            (a) =>
              a.interfaceName === settings.interfaceName &&
              a.family === 'IPv4' &&
              !a.internal &&
                  a.cidr
          );
        const address =
          addresses.find((a) => a.address === settings.address) ??
          (addresses.length === 1 ? addresses[0] : undefined);
        if (!address) {
          this.error = 'peer_interface_unavailable';
          await this.stop(true);
          return;
        }
        if (address.address !== settings.address) {
          await this.stop(true);
          const updated = await this.trust.refreshInterfaceAddress(
            this.configured.device.deviceId,
            settings,
            address.address
          );
          if (!updated) {
            this.configured = await this.trust.configured();
            return;
          }
          this.configured = {
            ...this.configured,
            settings: { ...settings, address: address.address }
          };
        }
        if (!this.listener) {
          try {
            await this.listen();
          } catch {
            this.error = 'peer_listener_unavailable';
          }
        }
      })
        .catch(() => {
          this.error = 'peer_interface_unavailable';
        })
        .finally(() => {
          checking = false;
        });
    }, 1000);
    this.monitor.unref?.();
  }

  async command(token: string, action: string, input: unknown = {}): Promise<unknown> {
    if (this.closed) throw new PeerTrustError('peer_service_closed', 503);
    const work = this.dispatch(token, action, input);
    this.commands.add(work);
    try {
      return await work;
    } finally {
      this.commands.delete(work);
    }
  }

  private async configure(token: string, config: z.infer<typeof PeerConfigureSchema>) {
    if (this.closed) throw new PeerTrustError('peer_service_closed', 503);
    if (config.enabled) this.selected(config);
    const device = await this.trust.ensureLocal(
      token,
      config.label,
      this.platform.generateCertificate
    );
    await this.stop();
    const { label: _label, ...settings } = config;
    await this.trust.configure(token, settings);
    this.configured = { device, settings };
    this.error = null;
    if (settings.enabled) {
      try {
        await this.listen();
        await this.trust.configure(token, this.configured!.settings);
      } catch (error) {
        await this.stop();
        this.error =
          error instanceof PeerTrustError ? error.code : 'peer_listener_unavailable';
        throw new PeerTrustError(this.error, 503);
      }
    }
    return this.status(token);
  }

  private async dispatch(token: string, action: string, input: unknown): Promise<unknown> {
    await this.trust.session(token);
    if (['status', 'invite', 'cancel-invite'].includes(action)) parse(z.strictObject({}), input);
    switch (action) {
      case 'sync-resources': {
        const request = parse(
          z
            .object({
              resourceKind: z.enum(['session', 'artifact', 'model-config', 'document', 'memory']),
              cursor: z.string().min(1).max(16000).nullable().optional()
            })
            .strict(),
          input
        );
        if (!this.syncResources) throw new PeerTrustError('peer_sync_unavailable', 503);
        return this.syncResources.resources(token, request.resourceKind, request.cursor);
      }
      case 'webrtc': {
        if (!this.webRtc) throw new PeerTrustError('peer_webrtc_unavailable', 503);
        const request = parse(
          z
            .object({
              pairingId: z.string().refine(isEntityId),
              expiresAt: z.string().datetime().nullable()
            })
            .strict(),
          input
        );
        await this.trust.configureWebRtc(token, request.pairingId, request.expiresAt);
        if (!request.expiresAt) for (const stream of this.rtcStreams) stream.destroy();
        return { saved: true };
      }
      case 'relay': {
        const id = z.string().refine(isEntityId);
        const request = parse(
          z
            .object({
              pairingId: id,
              routes: z
                .array(
                  z
                    .object({
                      connectionId: id,
                      instanceId: id,
                      remoteDeviceId: id,
                      expiresAt: z.string().datetime()
                    })
                    .strict()
                )
                .max(4)
            })
            .strict(),
          input
        );
        await this.trust.configureRelay(token, request.pairingId, request.routes);
        await this.alternate?.refresh();
        return { saved: true };
      }
      case 'status':
        return this.status(token);
      case 'prepare': {
        const request = parse(PeerPrepareSchema, input);
        let target: string | undefined;
        if (request.code) {
          let value: unknown;
          try {
            value = JSON.parse(decodeUtf8Bytes(decodeBase64Text(request.code)));
          } catch {
            throw new PeerTrustError('peer_invitation_invalid', 400);
          }
          const invitation = parse(PeerInvitationSchema, value);
          const peer = this.platform.readCertificate(invitation.certificate);
          if (peer.deviceId !== invitation.deviceId)
            throw new PeerTrustError('peer_certificate_mismatch');
          if (invitation.expiresAt <= (await this.trust.time()))
            throw new PeerTrustError('peer_invitation_expired', 410);
          target = this.platform.endpoint(invitation.endpoint).hostname;
        }
        return this.serialized(async () => {
          if (this.closed) throw new PeerTrustError('peer_service_closed', 503);
          const address = selectPeerNetwork(this.network.addresses(), {
            saved: this.configured?.settings,
            target,
            contains: this.platform.containsAddress
          });
          if (!address)
            throw new PeerTrustError(
              target ? 'peer_same_network_required' : 'peer_network_unavailable', 503
            );
          const current = this.configured;
          if (
            this.listener && current?.settings.enabled &&
            current.settings.address === address.address &&
            current.settings.interfaceName === address.interfaceName
          )
            return this.status(token);
          return this.configure(token, {
            label: current?.device.label || 'KeeCo 设备',
            interfaceName: address.interfaceName,
            address: address.address,
            port: 0,
            enabled: true
          });
        });
      }
      case 'configure': {
        const config = parse(PeerConfigureSchema, input);
        return this.serialized(() => this.configure(token, config));
      }
      case 'invite': {
        if (!this.listener || !this.configured)
          throw new PeerTrustError('peer_listener_required', 409);
        const invitation = await this.trust.invite(token, this.endpoint()!);
        return {
          code: encodeBase64Text(new TextEncoder().encode(JSON.stringify(invitation)))
            .replaceAll('+', '-')
            .replaceAll('/', '_')
            .replace(/=+$/, ''),
          expiresAt: invitation.expiresAt
        };
      }
      case 'cancel-invite':
        await this.trust.cancelInvites(token);
        return { ok: true };
      case 'preview':
      case 'join': {
        const { code } = parse(PeerJoinSchema, input);
        let value: unknown;
        try {
          value = JSON.parse(decodeUtf8Bytes(decodeBase64Text(code)));
        } catch {
          throw new PeerTrustError('peer_invitation_invalid', 400);
        }
        const invitation = parse(PeerInvitationSchema, value);
        this.destination(invitation.endpoint);
        const peer = this.platform.readCertificate(invitation.certificate);
        if (peer.deviceId !== invitation.deviceId)
          throw new PeerTrustError('peer_certificate_mismatch');
        if (action === 'preview') {
          if (invitation.expiresAt <= (await this.trust.time()))
            throw new PeerTrustError('peer_invitation_expired', 410);
          return {
            label: invitation.label,
            endpoint: invitation.endpoint,
            fingerprint: peer.fingerprint,
            expiresAt: invitation.expiresAt
          };
        }
        const pair = await this.trust.begin(token, invitation, peer, this.listener?.port ?? null);
        await this.sync(token, pair.id);
        return { pairingId: pair.id };
      }
      case 'sync': {
        const { pairingId } = parse(PeerLocalRefSchema, input);
        return this.sync(token, pairingId);
      }
      case 'decide': {
        const { pairingId, approve } = parse(PeerDecisionSchema, input);
        await this.trust.decide(token, pairingId, approve);
        return { ok: true };
      }
      case 'revoke': {
        const { pairingId } = parse(PeerLocalRefSchema, input);
        await this.trust.revoke(token, pairingId);
        try {
          await this.sync(token, pairingId);
        } catch {
          /* durable pending receipt is visible */
        }
        return { ok: true };
      }
      case 'sessions-list':
      case 'sessions-request':
        if (!this.sessionAccess) throw new PeerTrustError('peer_sessions_unavailable', 503);
        return this.sessionAccess.local(token, action, input);
      case 'grant': {
        const grant = parse(PeerGrantSchema, input);
        return this.authorization.approve(
          token,
          grant,
          grant.session && this.sessionAccess
            ? () => this.sessionAccess!.validateScope(token, grant.session!)
            : grant.handoff && this.handoffResources
            ? () => this.handoffResources!.validateScope(token, grant.handoff!)
            : grant.sync && this.syncResources
              ? () => this.syncResources!.validateScope(token, grant.sync!)
              : grant.scope && this.files
                ? () => this.files!.validateScope(token, grant.scope!)
                : undefined
        );
      }
      case 'revoke-grant': {
        const { pairingId, grantId } = parse(PeerGrantRevokeSchema, input);
        await this.authorization.revoke(token, pairingId, grantId);
        return { ok: true };
      }
      case 'inspect': {
        const { pairingId } = parse(PeerLocalRefSchema, input);
        const pair = await this.trust.owned(token, pairingId);
        if (pair.state !== 'paired') throw new PeerTrustError('peer_not_authorized');
        await this.hello(pair);
        const grants = parse(
          z.array(PeerGrantViewSchema).max(100),
          await this.call(pair, '/v1/grants', { version: 1, pairingId })
        );
        const grant = grants.find(
          (g) =>
            g.pairingId === pairingId &&
            g.resourceId === pair.peerDeviceId &&
            g.action === 'device.status.read' &&
            !g.revoked
        );
        if (!grant) throw new PeerTrustError('peer_grant_unavailable');
        const credential = parse(
          PeerCredentialSchema,
          await this.call(pair, '/v1/credentials', { version: 1, pairingId, grantId: grant.id })
        );
        if (credential.grantId !== grant.id || credential.resourceId !== pair.peerDeviceId)
          throw new PeerTrustError('peer_response_invalid', 502);
        const result = parse(
          PeerStatusResourceSchema,
          await this.call(
            pair,
            '/v1/resources/status',
            { version: 1, resourceId: pair.peerDeviceId, action: 'device.status.read' },
            credential.token
          )
        );
        if (result.deviceId !== pair.peerDeviceId)
          throw new PeerTrustError('peer_response_invalid', 502);
        // Revocation during the remote read does not reopen local access.
        if ((await this.trust.owned(token, pairingId)).state !== 'paired')
          throw new PeerTrustError('peer_not_authorized');
        return result;
      }
      default:
        if (this.files && (action.startsWith('files-') || action.startsWith('transfer-')))
          return this.files.local(token, action, input);
        throw new PeerTrustError('peer_operation_unavailable', 404);
    }
  }

  private endpoint(): string | null {
    return this.listener && this.configured
      ? `https://${this.configured.settings.address}:${this.listener.port}`
      : null;
  }

  private async status(token: string): Promise<PeerConnectionsStatus> {
    const device = await this.trust.local(token);
    const now = await this.trust.time();
    return {
      available: true,
      listener: this.listener
        ? 'listening'
        : this.configured?.settings.enabled
          ? 'unavailable'
          : 'off',
      error: this.error,
      endpoint: this.endpoint(),
      settings: this.configured?.settings ?? null,
      device: device
        ? { deviceId: device.deviceId, label: device.label, fingerprint: device.fingerprint }
        : null,
      pairs: await Promise.all(
        (await this.trust.pairs(token)).map(async (pair) => ({
          id: pair.id,
          peerDeviceId: pair.peerDeviceId,
          label: pair.label,
          fingerprint: pair.peerFingerprint,
          endpoint: pair.endpoint,
          direction: pair.direction,
          state: pair.state === 'pending' && pair.expiresAt <= now ? 'expired' : pair.state,
          acknowledged: pair.acknowledged,
          revocationPending: pair.revocationPending,
          relayRoutes: pair.relayRoutes ?? [],
          webRtcExpiresAt: pair.webRtcExpiresAt ?? null,
          grants: await this.authorization.grants(pair.id)
        }))
      )
    };
  }

  private async hello(pair: PeerPair) {
    const hello = parse(PeerHelloSchema, await this.call(pair, '/v1/hello', { version: 1 }));
    if (hello.deviceId !== pair.peerDeviceId || !hello.capabilities.includes('device.status.read'))
      throw new PeerTrustError('peer_capability_unavailable', 409);
    if (this.peerLimits.size >= 200) this.peerLimits.clear();
    this.peerLimits.set(pair.id, hello.limits);
    return hello;
  }

  async call(
    pair: PeerPair,
    path: string,
    body: unknown,
    token?: string,
    binaryResponse = false,
    signal?: AbortSignal
  ) {
    if (pair.state === 'paired') {
      const fresh = await this.trust.pair(pair.id);
      if (fresh.state !== 'paired') throw new PeerTrustError('peer_not_authorized');
      pair = fresh;
    }
    const keys = await this.trust.key(pair.localDeviceId);
    if (path === '/v1/sessions/request' && !this.peerLimits.get(pair.id)?.sessionResponseBytes) {
      const hello = parse(PeerHelloSchema, await this.call(pair, '/v1/hello', { version: 1, capabilities: ['session.access'] }));
      if (hello.deviceId !== pair.peerDeviceId || !hello.capabilities.includes('session.access') || !hello.limits.sessionResponseBytes)
        throw new PeerTrustError('peer_capability_unavailable', 409);
      if (this.peerLimits.size >= 200) this.peerLimits.clear();
      this.peerLimits.set(pair.id, hello.limits);
    }
    const limits = path === '/v1/hello' ? undefined : this.peerLimits.get(pair.id);
    if (limits && new TextEncoder().encode(JSON.stringify(body)).byteLength > limits.requestBytes)
      throw new PeerTrustError('peer_request_too_large', 413);
    const input = {
      ...(limits && !binaryResponse ? { responseLimit: path === '/v1/sessions/request' ? limits.sessionResponseBytes ?? limits.responseBytes : limits.responseBytes } : {}),
      binaryResponse,
      ...(signal ? { signal } : {}),
      endpoint: pair.endpoint ?? 'https://127.0.0.1:1',
      certificate: keys.device.certificate,
      privateKey: keys.privateKey,
      peerCertificate: pair.peerCertificate,
      path,
      body,
      ...(token ? { token } : {})
    };
    try {
      if (!pair.endpoint) throw new PeerTrustError('peer_endpoint_unavailable', 503);
      return await this.platform.request({
        ...input,
        localAddress: this.destination(pair.endpoint)
      });
    } catch (error) {
      // Only reachability failures permit a route change, never a remote denial.
      if (
        !(error instanceof PeerTrustError) ||
        ![
          'peer_endpoint_unavailable',
          'peer_listener_required',
          'peer_interface_unavailable',
          'peer_endpoint_outside_interface',
          'peer_tls_connection_failed',
          'peer_transport_unavailable'
        ].includes(error.code)
      )
        throw error;
      const current = await this.trust.pair(pair.id);
      if (current.state !== 'paired') throw error;
      const recovered = await this.rediscover(current, signal).catch(() => null);
      signal?.throwIfAborted();
      if (recovered?.endpoint)
        return this.platform.request({
          ...input,
          endpoint: recovered.endpoint,
          localAddress: this.destination(recovered.endpoint)
        });
      if (!this.alternate) throw error;
      let socket: Duplex | undefined;
      if (
        this.webRtc &&
        current.webRtcExpiresAt &&
        current.webRtcExpiresAt > (await this.trust.time()) &&
        path !== '/v1/transports/webrtc'
      ) {
        try {
          socket = await this.webRtc.connect(async (sdp) => {
            const signalSocket = await this.alternate!.connect(current);
            try {
              const { token: _token, ...signalInput } = input;
              const answer = await this.platform.request({
                ...signalInput,
                socket: signalSocket,
                path: '/v1/transports/webrtc',
                body: { version: 1, pairingId: current.id, sdp },
                binaryResponse: false
              });
              return parse(
                z.object({ version: z.literal(1), sdp: z.string().max(24000) }).strict(),
                answer
              ).sdp;
            } finally {
              signalSocket.destroy();
            }
          });
        } catch {
          /* The same target may still be reached by its approved relay. */
        }
      }
      socket ??= await this.alternate.connect(current);
      try {
        return await this.platform.request({ ...input, socket });
      } finally {
        socket.destroy();
      }
    }
  }

  private readonly discoveryAttempts = new Map<string, number>();
  private async rediscover(pair: PeerPair, signal?: AbortSignal): Promise<PeerPair | null> {
    if (!this.discovery || pair.state !== 'paired' || !this.configured || !this.listener)
      return null;
    const now = Date.now();
    for (const [id, time] of this.discoveryAttempts)
      if (time + 30000 <= now) this.discoveryAttempts.delete(id);
    if (this.discoveryAttempts.has(pair.id) || this.discoveryAttempts.size >= 200) return null;
    this.discoveryAttempts.set(pair.id, now);
    const settings = this.configured.settings;
    const result = await this.discovery.scan(
      { interfaceName: settings.interfaceName, address: settings.address },
      signal
    );
    const keys = await this.trust.key(pair.localDeviceId);
    for (const candidate of result.candidates
      .filter((c) => c.supportedDiscoveryVersion && c.expiresAt > new Date().toISOString())
      .slice(0, 8)) {
      signal?.throwIfAborted();
      const endpoint = `https://${candidate.address}:${candidate.port}`;
      if (endpoint === pair.endpoint) continue;
      try {
        const hello = parse(
          PeerHelloSchema,
          await this.platform.request({
            endpoint,
            localAddress: this.destination(endpoint),
            certificate: keys.device.certificate,
            privateKey: keys.privateKey,
            peerCertificate: pair.peerCertificate,
            path: '/v1/hello',
            body: { version: 1, capabilities: [] },
            ...(signal ? { signal } : {})
          })
        );
        if (hello.deviceId !== pair.peerDeviceId) continue;
        // Discovery only proposes an address. Pinned TLS proves the already trusted identity.
        return await this.trust.refreshVerifiedEndpoint(pair.id, pair.peerFingerprint, endpoint);
      } catch {
        signal?.throwIfAborted();
      }
    }
    return null;
  }

  private async sync(token: string, pairingId: string) {
    let pair = await this.trust.owned(token, pairingId);
    if (pair.state === 'revoked') {
      if (pair.revocationPending) {
        const receipt = parse(
          PeerPairReceiptSchema,
          await this.call(pair, '/v1/pair/revoke', { version: 1, pairingId })
        );
        if (
          receipt.state !== 'revoked' ||
          receipt.pairingId !== pair.id ||
          receipt.deviceId !== pair.peerDeviceId ||
          receipt.peerDeviceId !== pair.localDeviceId
        )
          throw new PeerTrustError('peer_receipt_mismatch');
        await this.trust.revocationDelivered(token, pairingId);
      }
      return { state: 'revoked' };
    }
    // Only the requester may apply the issuer's receipt. A remote report must
    // never approve an incoming request on behalf of this device's owner.
    if (pair.direction !== 'outgoing') return { state: pair.state };
    await this.hello(pair);
    let receipt: z.infer<typeof PeerPairReceiptSchema>;
    try {
      receipt = parse(
        PeerPairReceiptSchema,
        await this.call(pair, '/v1/pair/receipt', { version: 1, pairingId })
      );
    } catch (error) {
      if (
        !(error instanceof PeerTrustError) ||
        error.code !== 'peer_pair_not_found' ||
        pair.direction !== 'outgoing' ||
        pair.state !== 'pending'
      )
        throw error;
      const retry = await this.trust.invitationForRetry(pair);
      if (
        !retry?.invitation ||
        !retry.request ||
        retry.invitation.expiresAt <= (await this.trust.time())
      )
        throw new PeerTrustError('peer_invitation_expired', 410);
      receipt = parse(
        PeerPairReceiptSchema,
        await this.call(pair, '/v1/pair/request', parse(PeerPairRequestSchema, retry.request))
      );
    }
    pair = await this.trust.applyReceipt(token, pairingId, receipt);
    if (pair.state === 'paired') {
      const ack = parse(
        PeerPairReceiptSchema,
        await this.call(pair, '/v1/pair/ack', { version: 1, pairingId })
      );
      if (
        ack.pairingId !== pair.id ||
        ack.deviceId !== pair.peerDeviceId ||
        ack.peerDeviceId !== pair.localDeviceId ||
        !ack.acknowledged
      )
        throw new PeerTrustError('peer_receipt_mismatch');
      await this.trust.markAcknowledged(token, pairingId);
    }
    return { state: pair.state };
  }

  private async handle(
    deviceId: string,
    path: string,
    body: unknown,
    peer: PeerCertificate,
    remote: string,
    token: string | null
  ): Promise<unknown> {
    if (this.closed) throw new PeerTrustError('peer_service_closed', 503);
    await this.trust.key(deviceId);
    switch (path) {
      case '/v1/transports/webrtc': {
        if (!this.webRtc) throw new PeerTrustError('peer_webrtc_unavailable', 503);
        const request = parse(
          z
            .object({
              version: z.literal(1),
              pairingId: z.string().refine(isEntityId),
              sdp: z.string().max(24000)
            })
            .strict(),
          body
        );
        await this.trust.proof(deviceId, peer, request.pairingId);
        const pair = await this.trust.pair(request.pairingId);
        if (!pair.webRtcExpiresAt || pair.webRtcExpiresAt <= (await this.trust.time()))
          throw new PeerTrustError('peer_webrtc_not_approved');
        return {
          version: 1,
          sdp: await this.webRtc.answer(request.sdp, (stream) =>
            this.acceptTransport(pair, stream, 'webrtc')
          )
        };
      }
      case '/v1/hello': {
        if (typeof body === 'object' && body !== null && 'version' in body && body.version !== 1)
          throw new PeerTrustError('peer_version_unsupported', 409);
        const requested = parse(PeerHelloRequestSchema, body);
        return {
          version: 1,
          deviceId,
          transport: 'TLSv1.3',
          capabilities: [
            ...new Set([
              'device.status.read',
              ...(requested.capabilities ?? []).filter((capability) => {
                if (capability === 'session.access') return Boolean(this.sessionAccess);
                if (capability === 'resource.sync') return Boolean(this.syncResources);
                if (capability === 'resource.handoff') return Boolean(this.handoffResources);
                if (capability === 'task.continuation')
                  return this.tasks?.continuationAvailable === true;
                if (capability.startsWith('task.')) return Boolean(this.tasks);
                return Boolean(this.files);
              })
            ])
          ],
          limits: { requestBytes: 32768, responseBytes: 65536, concurrency: 32, ...(requested.capabilities?.includes('session.access') && this.sessionAccess ? { sessionResponseBytes: this.platform.sessionResponseBytes ?? 1048576 } : {}) }
        };
      }
      case '/v1/pair/request': {
        const input = parse(PeerPairRequestSchema, body);
        const endpoint = input.replyPort ? `https://${remote}:${input.replyPort}` : null;
        if (endpoint) this.destination(endpoint);
        return this.trust.receive(deviceId, peer, input, endpoint);
      }
      case '/v1/pair/receipt':
        return this.trust.receipt(deviceId, peer, parse(PeerPairRefSchema, body).pairingId);
      case '/v1/pair/ack':
        return this.trust.acknowledge(deviceId, peer, parse(PeerPairRefSchema, body).pairingId);
      case '/v1/pair/revoke':
        return this.trust.receiveRevocation(
          deviceId,
          peer,
          parse(PeerPairRefSchema, body).pairingId
        );
      case '/v1/grants': {
        const request = parse(PeerGrantQuerySchema, body);
        return (await this.authorization.visible(deviceId, peer, request.pairingId)).filter(
          (g) => g.action === (request.action ?? 'device.status.read')
        );
      }
      case '/v1/credentials': {
        const input = parse(PeerCredentialRequestSchema, body);
        return this.authorization.issue(deviceId, peer, input.pairingId, input.grantId);
      }
      case '/v1/resources/status': {
        const input = parse(PeerResourceRequestSchema, body);
        if (!token) throw new PeerTrustError('peer_use_credential_required', 401);
        await this.authorization.authorize(deviceId, peer, token, input.resourceId, input.action);
        const local = (await this.trust.key(deviceId)).device;
        return { version: 1, deviceId: local.deviceId, label: local.label, transport: 'TLSv1.3' };
      }
      default:
        if (this.sessionAccess && path.startsWith('/v1/sessions/'))
          return this.sessionAccess.remote(deviceId, peer, path, body, token);
        if (this.handoffResources && path.startsWith('/v1/handoff/'))
          return this.handoffResources.remote(deviceId, peer, path, body, token);
        if (this.syncResources && path.startsWith('/v1/sync/'))
          return this.syncResources.remote(deviceId, peer, path, body, token);
        if (this.tasks && path.startsWith('/v1/tasks/'))
          return this.tasks.remote(deviceId, peer, path, body, token);
        if (this.files && path.startsWith('/v1/files/'))
          return this.files.remote(deviceId, peer, path, body, token);
        throw new PeerTrustError('peer_operation_unavailable', 404);
    }
  }

  async close() {
    this.closed = true;
    for (const stream of this.rtcStreams) stream.destroy();
    await this.webRtc?.close();
    await this.alternate?.close();
    await Promise.allSettled(
      [...this.relayOpening.values()].map(async (opening) => (await opening).close())
    );
    this.relayListeners.clear();
    this.relayOpening.clear();
    await this.files?.close();
    await this.tail;
    await this.stop();
    await Promise.allSettled(this.commands);
  }
}
