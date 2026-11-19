export type KeeObservationMode = 'self' | 'represent-owner';

type KeeReadIdentity =
  | { observationMode: 'self'; authority: { kind: 'membership'; id: string; revision: number } }
  | {
      observationMode: 'represent-owner';
      representedUserId: string;
      authority: { kind: 'attention' | 'decision'; id: string };
    };

/** Private Kee receipt and its original, independently authorized Session evidence. */
export interface KeeEvent {
  id: string;
  sessionId: string;
  sessionTitle: string;
  state: 'received' | 'pending' | 'participated' | 'failed' | 'unknown';
  occurredAt: string;
  progress?: 'queued' | 'reading';
  decisionSource?: boolean;
  quiet?: boolean;
  sourceAuthor?: { id: string; name: string };
  methods?: { revision: string; guidance: string; adoptedAt: string; active: boolean }[];
  title: string;
  summary?: string;
  watch?: string;
  evidence: { inputId: string; quote: string }[];
  retryable?: boolean;
  kind?: 'observation';
  /** A later signed correction to a source used by this judgment. */
  corrections?: { inputId: string; quote: string }[];
  /** Previous participation whose delivered judgment was reconsidered. */
  reviewOf?: string;
  /** Recorded at the governed model dispatch, from the authenticated local owner. */
  attribution?: KeeReadIdentity & {
    observerId: string;
    judgmentAuthorId: string;
  };
  /** Captured atomically when the private judgment was delivered. */
  delivery?: {
    action: 'private-judgment';
    mode: KeeObservationMode;
    executorId: string;
    representedUserId: string | null;
    authorityId: string;
    deliveredAt: string;
  };
  reviewOutcome?: 'supported' | 'withdrawn' | 'undetermined';
  /** Owner may choose how to use this review in later observations of this decision. */
  methodRevision?: string;
  adoptedMethod?: string;
  appliedMethod?: { guidance: string; reviewId?: string };
  /** Only decision receipts can change the session's current observation. */
  attention?: {
    mode: 'available' | 'active' | 'replace';
    /** Opaque setting version, including after an observation has stopped. */
    revision: string | null;
    guidance?: string;
    observationMode: KeeObservationMode;
    selfAvailable: boolean;
    paused?: boolean;
    inviteFromInputSeq?: number;
    currentDecision?: { inputId: string; quote: string };
  };
}

export interface KeeActivity {
  attempt: string;
  eventId: string;
  sessionId: string;
  title: string;
  state: string;
  instructionGrant?: { grantId: string; revision: number; deviceId: string };
  observation?: {
    subjectId: string;
    representedUserId: string | null;
    authorityId: string;
    authorityKind: 'membership' | 'attention' | 'decision';
    membershipRevision: number | null;
    observedAt: string | null;
  };
  delivery?: NonNullable<KeeEvent['delivery']>;
}

/** The originating host owns the subject, judgments and adopted methods. */
export interface KeeRuntimeActivity {
  id: string;
  runId: string;
  sessionId: string;
  time: string;
  action: string;
  status: string | null;
  authority: {
    subjectId: string;
    representedUserId: string;
    bindingId: string;
    inputId: string;
    peerGrant: string | null;
  } | null;
}
export interface KeeSharedSession {
  runtime?: KeeRuntimeActivity[];
  identity?: string;
  subjectId: string;
  sessionId: string;
  events: KeeEvent[];
  memory?: { text: string; revision: number } | null;
  activity: KeeActivity[];
}

import { z } from 'zod';

export const keePublicIdentity = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{59}$/
  );
export const keeTargetSchema = z.strictObject({
  pairingId: z.uuidv7(),
  grantId: z.uuidv7(),
  targetDeviceId: z.uuidv7(),
  sessionId: z.uuidv7()
});
export const keeContributionSchema = z
  .strictObject({
    version: z.literal(1),
    operation: z.enum(['publish', 'observe']),
    requestId: z.uuidv7(),
    identity: keePublicIdentity,
    target: keeTargetSchema,
    mode: z.enum(['self', 'represent-owner']),
    sourceSessionId: z.uuidv7().nullable(),
    eventId: z.uuidv7().nullable(),
    title: z.string().min(1).max(160),
    summary: z.string().max(1200),
    methods: z
      .array(z.object({ revision: z.uuidv7(), guidance: z.string().max(300), active: z.boolean() }))
      .max(64),
    sourceMode: z.enum(['self', 'represent-owner']).nullable(),
    sourceAuthorityId: z.uuidv7().nullable(),
    sourceDeliveredAt: z.iso.datetime().nullable()
  })
  .refine((r) =>
    r.operation === 'publish'
      ? !!(
          r.sourceSessionId &&
          r.eventId &&
          r.sourceMode &&
          r.sourceAuthorityId &&
          r.sourceDeliveredAt
        )
      : !r.sourceSessionId &&
        !r.eventId &&
        !r.sourceMode &&
        !r.sourceAuthorityId &&
        !r.sourceDeliveredAt &&
        !r.summary &&
        !r.methods.length
  );
export type KeeContribution = z.infer<typeof keeContributionSchema>;
export const signedKeeContribution = z.strictObject({
  record: keeContributionSchema,
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/)
});
export interface KeeCollaborationReceipt {
  observedCount?: number | null;
  id: string;
  subjectId: string;
  mode: KeeObservationMode;
  representedUserId: string | null;
  grantId: string;
  grantRevision: number;
  membershipId: string | null;
  membershipRevision: number | null;
  sessionId: string;
  deviceId: string;
  recordedAt: string;
  record: KeeContribution;
}

export interface KeeOutboundActivity {
  id: string;
  status: 'pending' | 'unconfirmed' | 'confirmed';
  record: KeeContribution;
  receipt: KeeCollaborationReceipt | null;
  requestedAt: string;
}

export const keeSyncHeader = z.strictObject({
  operation: z.literal('kee-session-sync-v1'),
  issuedAt: z.iso.datetime(),
  identity: keePublicIdentity,
  target: keeTargetSchema,
  stream: z.uuidv7(),
  sourceSession: z.uuidv7(),
  revision: z.number().int().positive().safe(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  parts: z.number().int().min(1).max(1024),
  stopped: z.boolean()
});
export type KeeSyncHeader = z.infer<typeof keeSyncHeader>;
export const keeSyncPart = z
  .strictObject({
    header: keeSyncHeader,
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
    part: z.number().int().nonnegative(),
    data: z
      .string()
      .max(12000)
      .regex(/^[A-Za-z0-9_-]*$/)
  })
  .refine(
    (v) =>
      v.part < v.header.parts &&
      (v.header.stopped ? v.part === 0 && v.header.parts === 1 && !v.data : !!v.data)
  );
export interface KeeSnapshotRef {
  stream: string;
  revision: number;
  parts: number;
  digest: string;
  subjectId: string;
  sessionId: string;
  sourceSession: string;
  title: string;
  updatedAt: string;
}

/** Fresh proof from the source device. Keep routing fields in a fixed order across transports. */
export function keeReadMessage(
  challenge: string,
  target: KeeContribution['target'],
  document: unknown
) {
  return JSON.stringify([
    'kee-read-v1',
    challenge,
    target.targetDeviceId,
    target.pairingId,
    target.grantId,
    target.sessionId,
    document
  ]);
}

export const keeReadPageSize = 48_000;
export const keeReadPages = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  parts: z
    .number()
    .int()
    .min(1)
    .max(Math.ceil((16 * 1024 * 1024) / keeReadPageSize))
});

export async function readKeePages(
  pages: unknown,
  load: (digest: string, part: number) => Promise<string>
): Promise<unknown> {
  const { digest, parts } = keeReadPages.parse(pages);
  const chunks = new Uint8Array(parts * keeReadPageSize);
  let total = 0;
  for (let n = 0; n < parts; n++) {
    const data = await load(digest, n);
    if (typeof data !== 'string' || !data.length || data.length > (keeReadPageSize * 4) / 3)
      throw new Error('读取分片失败。');
    const raw = Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
      c.charCodeAt(0)
    );
    if (n < parts - 1 && raw.length !== keeReadPageSize) throw new Error('读取分片不完整。');
    chunks.set(raw, total);
    total += raw.length;
  }
  const content = chunks.subarray(0, total);
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', content)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  if (actual !== digest) throw new Error('来源内容已变化，请重新读取。');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
}
