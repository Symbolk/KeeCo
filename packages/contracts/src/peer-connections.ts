import { z } from 'zod';
import { keePublicIdentity } from './kee-workspace.js';

const id = z.uuidv7().regex(/^[a-f0-9-]+$/);
const certificate = z.string().min(200).max(8192);
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const fileAction = z.enum([
  'device.status.read',
  'project.files.read',
  'task.execute',
  'resource.sync',
  'resource.handoff',
  'session.access'
]);
export const PeerSessionScopeSchema = z
  .strictObject({
    sessionIds: z.array(id).min(1).max(32),
    keeIdentity: keePublicIdentity.optional(),
    actions: z
      .array(
        z.enum([
          'read',
          'input.submit',
          'control.stop',
          'approval.respond',
          'attachment.submit',
          'kee.read',
          'kee.contribute',
          'kee.guide',
          'kee.sync'
        ])
      )
      .min(1)
      .max(9)
  })
  .refine(
    (scope) => !scope.actions.includes('kee.guide') || scope.actions.includes('kee.read'),
    'Guiding Kee requires reading its current session'
  )
  .refine(
    (scope) =>
      (scope.actions.includes('kee.contribute') || scope.actions.includes('kee.sync')) ===
      !!scope.keeIdentity,
    'A contributing Kee must be named in the grant'
  )
  .refine((scope) => scope.actions.includes('read'), 'Session access requires read')
  .refine(
    (scope) =>
      !scope.actions.includes('attachment.submit') || scope.actions.includes('input.submit'),
    'Sending attachments requires input permission'
  );
export const PeerSessionBindingSchema = z.strictObject({
  pairingId: id,
  grantId: id,
  revision: z.number().int().positive(),
  deviceId: id,
  sessionId: id
});
export const PeerSessionRequestSchema = z.strictObject({
  version: z.literal(1),
  pairingId: id,
  grantId: id,
  targetDeviceId: id,
  sessionId: id,
  method: z.enum(['GET', 'POST']),
  path: z.string().min(1).max(500),
  query: z.record(z.string(), z.string()).default({}),
  body: z.unknown().optional()
});
export const PeerSessionResponseSchema = z.strictObject({
  status: z.number().int().min(200).max(599),
  body: z.unknown()
});
export const PeerHandoffScopeSchema = z.strictObject({
  resourceKind: z.enum(['document', 'artifact', 'memory', 'session']),
  resourceIds: z.array(id).min(1).max(32)
});
export const PeerSyncScopeSchema = z.strictObject({
  resourceKind: z.enum(['session', 'artifact', 'document', 'model-config', 'memory']),
  resourceIds: z.array(id).min(1).max(32),
  includeContent: z.boolean().optional(),
  allowImport: z.boolean(),
  retentionSeconds: z.number().int().min(60).max(86400)
});
export const PeerTaskLimitsSchema = z.strictObject({
  maxCalls: z.number().int().min(1).max(100),
  runDeadlineMs: z.number().int().min(1000).max(3600000),
  budgetCents: z.number().int().min(1).max(1000000000),
  capabilities: z.array(z.string().min(1).max(120)).max(32).optional(),
  respond: z.boolean().optional(),
  approvalMode: z.enum(['on_demand', 'always_ask']).optional()
});
const fileScope = z.strictObject({ projectId: id, pathPrefix: z.string().max(1000) });
const label = z.string().trim().min(1).max(64);
export const PeerInvitationSchema = z.strictObject({
  version: z.literal(1),
  invitationId: id,
  secret,
  deviceId: id,
  certificate,
  endpoint: z.string().max(200),
  expiresAt: z.iso.datetime(),
  label
});
/** Remote invitations never turn an arbitrary URL into a LAN endpoint. */
export const PeerRemoteInvitationSchema = PeerInvitationSchema.extend({
  version: z.literal(2),
  endpoint: z.null(),
  relay: z.strictObject({
    baseUrl: z.string().url().max(300),
    instanceId: id,
    deviceId: id,
    ticket: secret
  })
});
export const PeerAnyInvitationSchema = z.discriminatedUnion('version', [
  PeerInvitationSchema,
  PeerRemoteInvitationSchema
]);
export const PeerRemoteInviteSchema = z.strictObject({
  connectionId: id,
  ttlSeconds: z.number().int().min(60).max(86400),
  label: label.optional()
});
export const PeerRemoteJoinSchema = z.strictObject({
  code: z.string().min(100).max(16000),
  connectionId: id,
  ttlSeconds: z.number().int().min(60).max(86400)
});
export interface PeerNetworkService {
  id: string;
  name: string;
  baseUrl: string;
  instanceId: string;
}
export const PeerPairRequestSchema = z.strictObject({
  version: z.literal(1),
  pairingId: id,
  invitationId: id,
  secret,
  label,
  replyPort: z.number().int().min(1).max(65535).nullable(),
  purpose: z.literal('device-connect')
});
export const PeerPairRefSchema = z.strictObject({ version: z.literal(1), pairingId: id });
export const PeerPairReceiptSchema = z.strictObject({
  version: z.literal(1),
  pairingId: id,
  deviceId: id,
  peerDeviceId: id,
  state: z.enum(['pending', 'paired', 'rejected', 'revoked', 'expired']),
  acknowledged: z.boolean()
});
export const PeerGrantQuerySchema = PeerPairRefSchema.extend({ action: fileAction.optional() });
export const PeerCredentialRequestSchema = PeerPairRefSchema.extend({ grantId: id });
export const PeerResourceRequestSchema = z.strictObject({
  version: z.literal(1),
  resourceId: id,
  action: z.literal('device.status.read')
});
export const PeerPrepareSchema = z.strictObject({
  code: z.string().min(1).max(16000).optional(),
  label: label.optional()
});
export const PeerConfigureSchema = z.strictObject({
  label,
  interfaceName: z.string().min(1).max(128),
  address: z.ipv4(),
  port: z.number().int().min(0).max(65535),
  enabled: z.boolean()
});
export const PeerJoinSchema = z.strictObject({ code: z.string().min(100).max(16000) });
/** Discovery candidates carry no identity; identification only comes from
 * pinned-certificate probes against already-paired devices. */
export const PeerNearbyVerifySchema = z.strictObject({
  candidates: z
    .array(z.strictObject({ address: z.ipv4(), port: z.number().int().min(1).max(65535) }))
    .min(1)
    .max(8)
});
export type PeerNearbyVerify = z.infer<typeof PeerNearbyVerifySchema>;
export interface PeerNearbyIdentification {
  pairingId: string;
  deviceId: string;
  label: string;
  endpoint: string;
  candidate: { address: string; port: number };
}
export const PeerLocalRefSchema = z.strictObject({ pairingId: id });
export const PeerDecisionSchema = PeerLocalRefSchema.extend({ approve: z.boolean() });
export const PeerGrantSchema = PeerLocalRefSchema.extend({
  resourceId: id,
  scope: fileScope.optional(),
  execution: PeerTaskLimitsSchema.optional(),
  sync: PeerSyncScopeSchema.optional(),
  handoff: PeerHandoffScopeSchema.optional(),
  session: PeerSessionScopeSchema.optional(),
  action: fileAction,
  purpose: z.string().trim().min(1).max(120),
  ttlSeconds: z.number().int().min(60).max(86400)
});
export const PeerGrantRevokeSchema = PeerLocalRefSchema.extend({ grantId: id });
export const PeerGrantViewSchema = z.strictObject({
  id,
  pairingId: id,
  resourceId: id,
  scope: fileScope.optional(),
  execution: PeerTaskLimitsSchema.optional(),
  sync: PeerSyncScopeSchema.optional(),
  handoff: PeerHandoffScopeSchema.optional(),
  session: PeerSessionScopeSchema.optional(),
  action: fileAction,
  purpose: z.string().max(120),
  expiresAt: z.iso.datetime(),
  revision: z.number().int().positive(),
  revoked: z.boolean()
});
export const PeerCredentialSchema = z.strictObject({
  version: z.literal(1),
  token: secret,
  expiresAt: z.iso.datetime(),
  lifetimeMs: z.number().int().nonnegative().optional(),
  grantId: id,
  resourceId: id,
  action: fileAction
});
export const PeerStatusResourceSchema = z.strictObject({
  version: z.literal(1),
  deviceId: id,
  label,
  transport: z.literal('TLSv1.3')
});

export interface PeerConnectionView {
  id: string;
  peerDeviceId: string;
  label: string;
  fingerprint: string;
  verificationCode?: string;
  remote?: boolean;
  networkExpiresAt?: string | null;
  networkServiceId?: string | null;
  connectionMode?: 'lan-only' | 'direct-preferred' | 'relay-only';
  connection?: {
    state: 'connecting' | 'connected' | 'unavailable' | 'blocked';
    path: 'lan' | 'webrtc-direct' | 'wss-relay' | null;
    observedAt: string;
    error: string | null;
  };

  endpoint: string | null;
  direction: 'incoming' | 'outgoing';
  state: 'pending' | 'paired' | 'rejected' | 'revoked' | 'expired';
  acknowledged: boolean;
  revocationPending: boolean;
  relayRoutes?: {
    connectionId: string;
    instanceId: string;
    remoteDeviceId: string;
    expiresAt: string;
  }[];
  webRtcExpiresAt?: string | null;
  grants: z.infer<typeof PeerGrantViewSchema>[];
}
export interface PeerConnectionsStatus {
  available: boolean;
  remoteAvailable?: boolean;
  directAvailable?: boolean;
  listener: 'off' | 'listening' | 'unavailable';
  error: string | null;
  endpoint: string | null;
  device: {
    deviceId: string;
    label: string;
    fingerprint: string;
    certificate?: { expiresAt: string; state: 'valid' | 'expiring' | 'expired' };
  } | null;
  settings: { interfaceName: string; address: string; port: number; enabled: boolean } | null;
  pairs: PeerConnectionView[];
}

export const PeerHelloRequestSchema = z.strictObject({
  version: z.literal(1),
  capabilities: z
    .array(
      z.enum([
        'project.files.read',
        'material.transfer',
        'task.execute',
        'task.events',
        'task.respond',
        'task.materials',
        'task.continuation',
        'resource.sync',
        'resource.handoff',
        'session.access',
        'session.attachments'
      ])
    )
    .max(12)
    .optional()
});
export const PeerHelloSchema = z.strictObject({
  version: z.literal(1),
  deviceId: id,
  transport: z.literal('TLSv1.3'),
  capabilities: z
    .array(
      z.enum([
        'device.status.read',
        'project.files.read',
        'material.transfer',
        'task.execute',
        'task.events',
        'task.respond',
        'task.materials',
        'task.continuation',
        'resource.sync',
        'resource.handoff',
        'session.access',
        'session.attachments'
      ])
    )
    .max(12),
  limits: z.strictObject({
    requestBytes: z.number().int().positive().max(32768),
    responseBytes: z.number().int().positive().max(65536),
    sessionResponseBytes: z.number().int().positive().max(1048576).optional(),
    attachmentRequestBytes: z.number().int().positive().max(393216).optional(),
    concurrency: z.number().int().positive().max(32)
  })
});

export type PeerGrantView = z.infer<typeof PeerGrantViewSchema>;
