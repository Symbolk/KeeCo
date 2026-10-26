/** Independent device relationships. No method binds or merges human accounts. */
export class PeerTrustError extends Error {
  constructor(
    readonly code: string,
    readonly statusCode = 403
  ) {
    super(code);
  }
}

export interface PeerCertificate {
  deviceId: string;
  certificate: string;
  fingerprint: string;
}
export interface LocalPeerDevice extends PeerCertificate {
  accountId: string;
  label: string;
}
export interface PeerListenerSettings {
  interfaceName: string;
  address: string;
  port: number;
  enabled: boolean;
}
export type PeerPairState = 'pending' | 'paired' | 'rejected' | 'revoked';
export interface PeerRelayRoute {
  connectionId: string;
  instanceId: string;
  remoteDeviceId: string;
  expiresAt: string;
}
export interface PeerPair {
  id: string;
  localDeviceId: string;
  invitationId: string;
  peerDeviceId: string;
  peerCertificate: string;
  peerFingerprint: string;
  label: string;
  endpoint: string | null;
  direction: 'incoming' | 'outgoing';
  state: PeerPairState;
  expiresAt: string;
  acknowledged: boolean;
  revocationPending: boolean;
  relayRoutes?: PeerRelayRoute[];
  webRtcExpiresAt?: string | null;
}
export interface PeerInvitation {
  version: 1;
  invitationId: string;
  secret: string;
  deviceId: string;
  certificate: string;
  endpoint: string;
  expiresAt: string;
  label: string;
}
export interface PeerPairRequest {
  version: 1;
  pairingId: string;
  invitationId: string;
  secret: string;
  label: string;
  replyPort: number | null;
  purpose: 'device-connect';
}
export interface PeerPairReceipt {
  version: 1;
  pairingId: string;
  deviceId: string;
  peerDeviceId: string;
  state: PeerPairState | 'expired';
  acknowledged: boolean;
}
export interface PeerGrant {
  id: string;
  pairingId: string;
  resourceId: string;
  action:
    | 'device.status.read'
    | 'project.files.read'
    | 'task.execute'
    | 'resource.sync'
    | 'resource.handoff'
    | 'session.access';
  session?: { sessionIds: string[]; actions: ('read' | 'input.submit' | 'control.stop' | 'approval.respond')[] };
  handoff?: { resourceKind: 'document' | 'artifact' | 'memory' | 'session'; resourceIds: string[] };
  sync?: {
    resourceKind: 'session' | 'artifact' | 'document' | 'model-config' | 'memory';
    resourceIds: string[];
    includeContent?: boolean | undefined;
    allowImport: boolean;
    retentionSeconds: number;
  };
  execution?: {
    maxCalls: number;
    runDeadlineMs: number;
    budgetCents: number;
    capabilities?: string[] | undefined;
    respond?: boolean | undefined;
    approvalMode?: 'on_demand' | 'always_ask' | undefined;
  };
  scope?: { projectId: string; pathPrefix: string };
  purpose: string;
  expiresAt: string;
  revision: number;
  revoked: boolean;
}
