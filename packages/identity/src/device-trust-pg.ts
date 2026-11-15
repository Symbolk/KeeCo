import { pgExecutor } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { requireDefaultIdentityCrypto, type IdentityCryptoPort } from './platform-crypto.js';
import type { LoginDeviceMetadata } from './login-devices.js';
import {
  type AuthorizationCacheLookup,
  type AuthorizationCacheSeed,
  type CachedAuthorizationDecision,
  type DeviceAuthorizationPort,
  type DeviceAuthorizationPrincipal,
  type DeviceCredentialDenial
} from './device-authorization.js';
import {
  DeviceTrustError,
  assertOutboundRotationSnapshot,
  PAIRING_PURPOSES,
  type DeviceConnectionView,
  type DeviceCredentialRotated,
  type DeviceCredentialStatus,
  type DeviceEndpoint,
  type DeviceEndpointPort,
  type DeviceTrustPort,
  type OutboundCredentialLookup,
  type OutboundCredentialPort,
  type OutboundCredentialRecordInput,
  type OutboundCredentialRotateInput,
  type OutboundCredentialSealer,
  type OutboundEnrollmentEndpoint,
  type OutboundResealResult,
  type OutboundSealMigrationResult,
  type OutboundTargetCredential,
  type PairingConsumed,
  type PairingInvitationIssued,
  type PairingPurpose
} from './device-trust.js';

/**
 * PostgreSQL adapter of the device trust port (W5-N1, EC-06b): the cloud twin
 * of `SqliteDeviceTrustStore` (`./device-trust-sqlite.ts`), semantically
 * identical for every method — same presented-proof derivation (I07), same
 * invitation lifecycle (H07 single-use, attempt-burning, purpose gate), same
 * generation swap (I15), same endpoint registry and same sealed outbound
 * registry (P1). PG rows are the sole authority: nothing here keeps an
 * in-memory mirror, and no method falls back to another store.
 *
 * The pure gates (endpoint/scope/generation/expiry validation) are reproduced
 * verbatim from the SQLite twin because that file is byte-frozen this round;
 * `DeviceTrustError` and its code vocabulary are imported, never redefined.
 * The one deliberate PG-native difference is transaction concurrency: the
 * SQLite adapter serializes in-process callers with `coordinate()` and CAS
 * guards, while this twin leans on PostgreSQL row locks (`FOR UPDATE`) and
 * keeps the same CAS guards for cross-process convergence.
 *
 * DDL is NOT in `migrations/` yet: A01 assigns the migration number and lands
 * the proposal at
 * `.local/edge-cloud-agents/acceptance-evidence/2026-10-18/a02-w5n1-device-trust-ddl-proposal.sql`.
 * Tests are written but never executed during development.
 */

export interface PgDeviceTrustOptions {
  /** Capture admission for the verified invitation owner and check it inside each pairing write. */
  pairingAdmission?(accountId: string): Promise<(client: PoolClient) => Promise<void>>;
  now?: () => Date;
  /** Invitation lifetime; the design default is ten minutes. */
  pairingTtlMs?: number;
  pairingMaxAttempts?: number;
  /** Cross-process connection lease lifetime (PG 0242 uses 45 seconds). */
  leaseTtlMs?: number;
  /** last_seen refresh throttle for leases (PG uses 15 seconds). */
  touchIntervalMs?: number;
  /**
   * Connection-view presence window: how recently a device without a live
   * lease must have been seen to read as `pending` instead of `expired`
   * (listDevices). A view policy, never a trust decision.
   */
  presenceWindowMs?: number;
  /** Platform crypto capability for key hashing and pairing code material. */
  crypto?: IdentityCryptoPort;
  /** Default offline authorization-cache lifetime (hard deadline from
   * effective time), mirroring SqliteDeviceAuthorizationOptions. */
  cacheTtlMs?: number;
  /**
   * Host-keyring sealing for the OUTBOUND credential registry. Absent ⇒ every
   * outbound write/read refuses OUTBOUND_SECRETS_UNAVAILABLE: there is
   * deliberately no plaintext or dev-key fallback on this path.
   */
  outboundSealer?: OutboundCredentialSealer;
}

interface DeviceSessionRow extends QueryResultRow {
  account_id: string;
  device_id: string;
}

interface InvitationRow extends QueryResultRow {
  id: string;
  account_id: string;
  issuing_device_id: string;
  purpose: string;
  max_attempts: number;
  attempts: number;
  expires_at: Date | string;
  consumed_at: Date | string | null;
  revoked_at: Date | string | null;
}

interface DeviceListRow extends QueryResultRow {
  id: string;
  user_agent: string | null;
  first_login_at: Date | string;
  last_seen_at: Date | string;
  blocked_at: Date | string | null;
  lease_expires_at: Date | string | null;
  generation: number | null;
}

/** Why a presented credential names no principal (device-authorization vocab). */
type PgCredentialState =
  | {
      state: 'valid';
      deviceId: string;
      accountId: string;
      ownerUserId: string | null;
      generation: number;
      expiresAt: string | null;
    }
  | { state: 'unknown' }
  | { state: 'blocked' }
  | { state: 'expired' };

interface OutboundRow extends QueryResultRow {
  account_link_id: string | null;
  account_id: string | null;
  device_id: string | null;
  target_scope: string;
  device_key: string;
  key_key_id: string | null;
  generation: string | number;
  expires_at: Date | string | null;
  base_url: string;
  target_tenant_id: string;
  learned_at: Date | string;
  updated_at: Date | string;
}

/** Pool or checked-out client, narrowed to the constant-SQL call shape. */
interface PgExecutor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

/** timestamptz values arrive as Date (no custom type parser on the pool). */
function isoOf(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function isoOfNullable(value: Date | string | null | undefined): string | null {
  return value === null || value === undefined ? null : isoOf(value);
}

/** STATE mapping shared with the SQLite twin, byte-identical refusal vocabulary. */
function mapInvitationState(row: InvitationRow, now: string): never {
  if (row.revoked_at) throw new DeviceTrustError('PAIRING_REVOKED');
  if (row.consumed_at) throw new DeviceTrustError('PAIRING_ALREADY_USED');
  if (isoOf(row.expires_at) <= now) throw new DeviceTrustError('PAIRING_EXPIRED');
  if (row.attempts >= row.max_attempts) throw new DeviceTrustError('PAIRING_TOO_MANY_ATTEMPTS');
  throw new DeviceTrustError('PAIRING_NOT_FOUND');
}

/**
 * Endpoint write gate: an absolute http(s) URL with a host, no userinfo
 * (embedded credentials), no query/hash (this is a base, not a request),
 * bounded length. Returns the NORMALIZED form so the registry stores one
 * spelling per device. Fail-closed on anything else.
 */
function validateEndpointBaseUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new DeviceTrustError('ENDPOINT_INVALID', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new DeviceTrustError('ENDPOINT_INVALID', 400);
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash) {
    throw new DeviceTrustError('ENDPOINT_INVALID', 400);
  }
  const normalized = url.toString();
  if (normalized.length > 2048) throw new DeviceTrustError('ENDPOINT_INVALID', 400);
  return normalized;
}

/** C0 controls and DEL are never legitimate in an opaque target scope. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validateOutboundScope(scope: string): string {
  if (
    typeof scope !== 'string' ||
    scope.length === 0 ||
    scope.length > 512 ||
    hasControlCharacter(scope)
  ) {
    throw new DeviceTrustError('OUTBOUND_RECORD_INVALID', 400);
  }
  return scope;
}

function canonicalOutboundGeneration(generation: number): number {
  if (
    typeof generation !== 'number' ||
    !Number.isInteger(generation) ||
    generation < 1 ||
    generation > Number.MAX_SAFE_INTEGER
  ) {
    throw new DeviceTrustError('OUTBOUND_RECORD_INVALID', 400);
  }
  return generation;
}

/**
 * N5 boundary contract (A01 ruling 2026-10-18, accepting timestamptz over a
 * literal BIGINT epoch-ms column): every instant in and out of this adapter
 * is canonical ISO-8601 UTC ("…Z"). `isoOf`/`isoOfNullable` normalize reads,
 * this gate normalizes the one caller-supplied deadline, and every trust
 * comparison is a string comparison on that canonical spelling against
 * `effectiveTrustNow` (max(now, floor), H14) or a timestamptz comparison
 * bound to the same spelling. No Date object is compared with an epoch
 * number. Unparseable input is refused here, before any durable write.
 *
 * Behaviour today, reported to A01 verbatim rather than claimed as stricter:
 * parseable non-canonical spellings are canonicalized, not rejected, and an
 * offset-less date-time is read by ECMAScript `Date.parse` in host local
 * time. A strict ISO-Z/offset-only gate would diverge this adapter from the
 * frozen SQLite twin, so it lands only on an explicit ruling.
 */
function normalizeOutboundExpiry(expiresAt: string | null | undefined): string | null {
  if (expiresAt === null || expiresAt === undefined || expiresAt === '') return null;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) throw new DeviceTrustError('OUTBOUND_RECORD_INVALID', 400);
  return new Date(parsed).toISOString();
}

/** int8 arrives as a string from node-postgres; the port speaks safe numbers. */
function canonicalGenerationOf(value: string | number): number {
  const generation = Number(value);
  if (!Number.isSafeInteger(generation)) {
    throw new DeviceTrustError('OUTBOUND_RECORD_INVALID', 400);
  }
  return generation;
}

/**
 * A CAS guard missed inside a transaction: the row moved under us. The
 * transaction is rolled back and the caller decides what the convergence
 * means (already-sealed / already-consumed).
 */
class PgCompareAndSwapMiss extends Error {
  readonly code = 'pg_compare_and_swap_failed';
  constructor() {
    super('pg_compare_and_swap_failed');
    this.name = 'PgCompareAndSwapMiss';
  }
}

function isCompareAndSwapFailure(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'pg_compare_and_swap_failed'
  );
}

/**
 * Unique-violation classifier by owning relation. Constraint names carry the
 * table name in this schema (explicit constraint names are pinned in the DDL
 * proposal), so no adapter has to know each generated suffix.
 */
function isPgUniqueViolation(error: unknown, relation: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if ((error as { code?: unknown }).code !== '23505') return false;
  const constraint = (error as { constraint?: unknown }).constraint;
  return typeof constraint === 'string' && constraint.includes(relation);
}

/**
 * PostgreSQL device-trust authority. Every mutation is one transaction; reads
 * and deadline decisions use the identity trust clock (`max(now, floor)`),
 * written by the same statements the SQLite twin uses so a rolled-back wall
 * clock cannot un-expire anything (H14).
 */
export class PgDeviceTrustStore
  implements DeviceTrustPort, DeviceEndpointPort, DeviceAuthorizationPort, OutboundCredentialPort
{
  private readonly now: () => Date;
  private readonly pairingTtlMs: number;
  private readonly pairingMaxAttempts: number;
  private readonly leaseTtlMs: number;
  private readonly touchIntervalMs: number;
  private readonly presenceWindowMs: number;
  private readonly cacheTtlMs: number;
  private readonly cryptoOption: IdentityCryptoPort | undefined;
  private readonly pairingAdmission: PgDeviceTrustOptions['pairingAdmission'];
  private readonly sealerOption: OutboundCredentialSealer | undefined;

  constructor(
    private readonly pool: Pool,
    options: PgDeviceTrustOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
    this.pairingTtlMs = options.pairingTtlMs ?? 10 * 60_000;
    this.pairingMaxAttempts = options.pairingMaxAttempts ?? 5;
    this.leaseTtlMs = options.leaseTtlMs ?? 45_000;
    this.touchIntervalMs = options.touchIntervalMs ?? 15_000;
    this.presenceWindowMs = options.presenceWindowMs ?? 15 * 60_000;
    this.cacheTtlMs = options.cacheTtlMs ?? 24 * 60 * 60_000;
    this.cryptoOption = options.crypto;
    this.sealerOption = options.outboundSealer;
    this.pairingAdmission = options.pairingAdmission;
  }

  // ---- Infrastructure ----------------------------------------------------

  private async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN', []);
      const result = await work(client);
      await client.query('COMMIT', []);
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK', []);
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  /** Resolved lazily so opening the store never needs a crypto capability. */
  private get identityCrypto(): IdentityCryptoPort {
    return this.cryptoOption ?? requireDefaultIdentityCrypto();
  }

  /**
   * max(now, floor) — the only time deadline comparisons may use. The floor is
   * the highest timestamp any trust write committed; reads never bump it.
   */
  private async effectiveTrustNow(executor: PgExecutor): Promise<string> {
    const wall = this.now().toISOString();
    const row = (
      await executor.query<{ floor: Date | string }>(
        'SELECT floor FROM identity_trust_clock WHERE singleton=1',
        []
      )
    ).rows[0];
    const floor = row ? isoOf(row.floor) : '';
    return floor > wall ? floor : wall;
  }

  /** Ratchets the floor upward only; called inside the mutation's transaction. */
  private async bumpTrustFloor(executor: PgExecutor, effective: string): Promise<void> {
    await executor.query(
      `INSERT INTO identity_trust_clock(singleton,floor) VALUES (1,$1)
       ON CONFLICT (singleton) DO UPDATE SET floor=GREATEST(identity_trust_clock.floor,EXCLUDED.floor)`,
      [effective]
    );
  }

  private async audit(
    executor: PgExecutor,
    input: {
      actorKind: 'account' | 'host';
      actorSubjectId: string | null;
      action: string;
      resourceType: string;
      resourceId: string;
      payload: unknown;
      at: string;
    }
  ): Promise<void> {
    await executor.query(
      `INSERT INTO identity_audit_log
         (tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
       VALUES ('',NULL,$1,$2,$3,$4,$5,$6,$7)`,
      [
        input.actorKind,
        input.actorSubjectId,
        input.action,
        input.resourceType,
        input.resourceId,
        JSON.stringify(input.payload),
        input.at
      ]
    );
  }

  /** Account+device facts strictly from a presented session token. */
  private async deviceSession(executor: PgExecutor, token: string): Promise<DeviceSessionRow> {
    if (!token.startsWith('acs_')) throw new DeviceTrustError('DEVICE_AUTH_REQUIRED', 401);
    const row = (
      await executor.query<DeviceSessionRow>(
        `SELECT s.account_id,s.device_id FROM identity_account_sessions s
         JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
         JOIN identity_accounts a ON a.id=s.account_id AND a.status='active' AND a.authentication_mode='account'
         JOIN identity_login_devices d ON d.id=s.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
         WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>$2`,
        [this.identityCrypto.sha256Hex(token), this.now().toISOString()]
      )
    ).rows[0];
    if (!row) throw new DeviceTrustError('DEVICE_AUTH_REQUIRED', 401);
    return { account_id: String(row.account_id), device_id: String(row.device_id) };
  }

  private async readInvitation(
    executor: PgExecutor,
    code: string
  ): Promise<InvitationRow | undefined> {
    return (
      await executor.query<InvitationRow>(
        `SELECT id,account_id,issuing_device_id,purpose,max_attempts,attempts,expires_at,consumed_at,revoked_at
         FROM identity_pairing_invitations WHERE code_hash=$1`,
        [this.identityCrypto.sha256Hex(code)]
      )
    ).rows[0];
  }

  // ---- DeviceTrustPort ---------------------------------------------------

  async createPairingInvitation(input: {
    token: string;
    purpose: PairingPurpose;
    ttlMs?: number;
    maxAttempts?: number;
  }): Promise<PairingInvitationIssued> {
    if (!(PAIRING_PURPOSES as readonly string[]).includes(input.purpose)) {
      throw new DeviceTrustError('PAIRING_PURPOSE_UNSUPPORTED');
    }
    const session = await this.deviceSession(this.pool, input.token);
    const effective = await this.effectiveTrustNow(this.pool);
    const expiresAt = new Date(
      Date.parse(effective) + (input.ttlMs ?? this.pairingTtlMs)
    ).toISOString();
    const maxAttempts = input.maxAttempts ?? this.pairingMaxAttempts;
    const checkPairing = await this.pairingAdmission?.(session.account_id);
    const invitationId = newEntityId();
    // The raw value exists only in this response; storage keeps its hash, so a
    // relay that observes traffic never holds a usable credential (H07).
    const code = `pair_${this.identityCrypto.randomUrlSafeToken()}`;
    await this.withTransaction(async (client) => {
      await checkPairing?.(client);
      await this.bumpTrustFloor(client, effective);
      await client.query(
        `INSERT INTO identity_pairing_invitations
           (id,account_id,issuing_device_id,purpose,code_hash,max_attempts,attempts,created_at,expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8)`,
        [
          invitationId,
          session.account_id,
          session.device_id,
          input.purpose,
          this.identityCrypto.sha256Hex(code),
          maxAttempts,
          effective,
          expiresAt
        ]
      );
      await this.audit(client, {
        actorKind: 'account',
        actorSubjectId: session.account_id,
        action: 'account.pairing.create',
        resourceType: 'pairing_invitation',
        resourceId: invitationId,
        payload: {},
        at: effective
      });
    });
    return { invitationId, code, purpose: input.purpose, expiresAt, maxAttempts };
  }

  async revokePairingInvitation(input: { token: string; invitationId: string }): Promise<void> {
    const session = await this.deviceSession(this.pool, input.token);
    const effective = await this.effectiveTrustNow(this.pool);
    await this.withTransaction(async (client) => {
      await this.bumpTrustFloor(client, effective);
      // account_id in the guard: a foreign invitation is indistinguishable
      // from a missing one — no cross-account existence leak (I07). An
      // already-revoked invitation still matches (COALESCE keeps the original
      // timestamp), making revoke idempotent.
      const revoked = await client.query(
        'UPDATE identity_pairing_invitations SET revoked_at=COALESCE(revoked_at,$1) WHERE id=$2 AND account_id=$3 AND consumed_at IS NULL',
        [effective, input.invitationId, session.account_id]
      );
      if ((revoked.rowCount ?? 0) === 0) {
        const row = (
          await client.query<{ account_id: string; consumed_at: Date | string | null }>(
            'SELECT account_id,consumed_at FROM identity_pairing_invitations WHERE id=$1',
            [input.invitationId]
          )
        ).rows[0];
        if (!row || String(row.account_id) !== session.account_id) {
          throw new DeviceTrustError('PAIRING_NOT_FOUND', 404);
        }
        if (row.consumed_at) throw new DeviceTrustError('PAIRING_ALREADY_USED');
      }
    });
  }

  async consumePairingInvitation(input: {
    code: string;
    deviceKey: string;
    metadata: LoginDeviceMetadata;
    /** Self-reported by the NEW device at pairing; validated before the
     * attempt burn (H07) and learned as source='pairing' exactly once. */
    endpointHint?: string;
  }): Promise<PairingConsumed> {
    if (!input.code || !input.deviceKey) throw new DeviceTrustError('PAIRING_NOT_FOUND', 404);
    // Validate BEFORE the attempt-burning transaction: a malformed hint must
    // not cost the invitation one of its hostile-confirmations budget (H07).
    const endpointBaseUrl =
      input.endpointHint === undefined ? null : validateEndpointBaseUrl(input.endpointHint);
    const effective = await this.effectiveTrustNow(this.pool);
    const invitation = await this.readInvitation(this.pool, input.code);
    if (!invitation) throw new DeviceTrustError('PAIRING_NOT_FOUND', 404);
    if (
      invitation.revoked_at ||
      invitation.consumed_at ||
      isoOf(invitation.expires_at) <= effective ||
      invitation.attempts >= invitation.max_attempts
    ) {
      mapInvitationState(invitation, effective);
    }
    const checkPairing = await this.pairingAdmission?.(invitation.account_id);
    // Batch A — burn one attempt under every validity condition. Committed on
    // its own: a failed bind below still spends the attempt, so repeated
    // hostile confirmations exhaust the invitation (H07). It also ratchets the
    // trust clock floor (H14).
    await this.withTransaction(async (client) => {
      await checkPairing?.(client);
      await this.bumpTrustFloor(client, effective);
      const burned = await client.query(
        'UPDATE identity_pairing_invitations SET attempts=attempts+1 WHERE id=$1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>$2 AND attempts<max_attempts',
        [invitation.id, effective]
      );
      if ((burned.rowCount ?? 0) !== 1) {
        // A concurrent actor moved the invitation between the read and this
        // update; report the state that now holds, never a guess.
        const current = await this.readInvitation(client, input.code);
        if (!current) throw new DeviceTrustError('PAIRING_NOT_FOUND', 404);
        mapInvitationState(current, effective);
      }
    });
    const deviceId = newEntityId();
    const keyHash = this.identityCrypto.sha256Hex(input.deviceKey);
    const userAgent = input.metadata.userAgent?.slice(0, 1024) ?? null;
    // Batch B — bind atomically: device row first (the consumed pointer and
    // the generation row reference it), then the single-consumption CAS.
    try {
      await this.withTransaction(async (client) => {
        await checkPairing?.(client);
        await client.query(
          `INSERT INTO identity_login_devices
             (id,account_id,key_hash,user_agent,first_ip,last_ip,first_login_at,last_login_at,last_seen_at,is_primary)
           VALUES ($1,$2,$3,$4,$5,$5,$6,$6,$6,false)`,
          [deviceId, invitation.account_id, keyHash, userAgent, input.metadata.ip, effective]
        );
        await client.query(
          `INSERT INTO identity_device_credential_generations
             (id,device_id,generation,key_hash,issued_at,expires_at,issued_via,retired_at)
           VALUES ($1,$2,1,$3,$4,NULL,$5,NULL)`,
          [newEntityId(), deviceId, keyHash, effective, `pairing:${invitation.id}`]
        );
        const consumed = await client.query(
          'UPDATE identity_pairing_invitations SET consumed_at=$1,consumed_device_id=$2 WHERE id=$3 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>$4 AND attempts<=max_attempts',
          [effective, deviceId, invitation.id, effective]
        );
        if ((consumed.rowCount ?? 0) !== 1) throw new PgCompareAndSwapMiss();
        await this.audit(client, {
          actorKind: 'account',
          actorSubjectId: invitation.account_id,
          action: 'account.pairing.consume',
          resourceType: 'login_device',
          resourceId: deviceId,
          payload: { invitationId: invitation.id, purpose: invitation.purpose },
          at: effective
        });
        // Endpoint learning rides the SAME atomic batch: no state where the
        // device exists with an endpoint its identity row never accepted.
        if (endpointBaseUrl !== null) {
          await client.query(
            "INSERT INTO identity_device_endpoints(device_id,base_url,learned_at,source) VALUES ($1,$2,$3,'pairing')",
            [deviceId, endpointBaseUrl, effective]
          );
          await this.audit(client, {
            actorKind: 'account',
            actorSubjectId: invitation.account_id,
            action: 'account.device.endpoint',
            resourceType: 'login_device',
            resourceId: deviceId,
            payload: { source: 'pairing', baseUrl: endpointBaseUrl },
            at: effective
          });
        }
      });
    } catch (error) {
      if (
        isPgUniqueViolation(error, 'identity_login_devices') ||
        isPgUniqueViolation(error, 'identity_device_credential_generations')
      ) {
        // The presented key already names a device identity somewhere — it
        // cannot be re-registered through pairing (I05/I07).
        throw new DeviceTrustError('DEVICE_KEY_ALREADY_BOUND');
      }
      if (isCompareAndSwapFailure(error)) {
        const current = await this.readInvitation(this.pool, input.code);
        if (!current) throw new DeviceTrustError('PAIRING_NOT_FOUND', 404);
        mapInvitationState(current, effective);
      }
      throw error;
    }
    // The inviting account's tenant — the consuming side's own membership
    // fact (batch 8 ruling (a)). Accounts are created with their membership
    // and owner user in one transaction, so the COALESCE always resolves; an
    // invitation whose account lost every tenant spelling is not consumable.
    const tenant = (
      await this.pool.query<{ tenant_id: string | null }>(
        `SELECT COALESCE(u.tenant_id, m.tenant_id) AS tenant_id
         FROM identity_accounts a
         LEFT JOIN identity_account_memberships m ON m.account_id=a.id
         LEFT JOIN identity_users u ON u.id=a.owner_user_id
         WHERE a.id=$1`,
        [invitation.account_id]
      )
    ).rows[0];
    const tenantId = tenant?.tenant_id;
    if (!tenantId) throw new DeviceTrustError('PAIRING_NOT_FOUND', 404);
    return {
      accountId: invitation.account_id,
      deviceId,
      generation: 1,
      tenantId: String(tenantId),
      // Pairing currently issues no offline deadline (see PairingConsumed).
      expiresAt: null
    };
  }

  async rotateDeviceCredential(input: {
    token: string;
    nextDeviceKey: string;
  }): Promise<DeviceCredentialRotated> {
    if (!input.nextDeviceKey) throw new DeviceTrustError('DEVICE_CREDENTIAL_MISSING');
    const session = await this.deviceSession(this.pool, input.token);
    const active = (
      await this.pool.query<{ generation: number }>(
        'SELECT generation FROM identity_device_credential_generations WHERE device_id=$1 AND retired_at IS NULL',
        [session.device_id]
      )
    ).rows[0];
    if (!active) throw new DeviceTrustError('DEVICE_CREDENTIAL_MISSING');
    return this.swapDeviceCredential({
      accountId: session.account_id,
      deviceId: session.device_id,
      retiredGeneration: Number(active.generation),
      nextDeviceKey: input.nextDeviceKey
    });
  }

  /**
   * Credential-authenticated rotation (03b production gap): the presented
   * CURRENT device key IS the whole proof — the active, unretired, unexpired
   * generation of an unblocked device on an active account, judged exactly
   * like the SQLite twin. Unknown, retired and blocked credentials share one
   * generic 401 (no existence leak); a genuine but expired credential is
   * typed DEVICE_CREDENTIAL_EXPIRED.
   */
  async rotateDeviceCredentialWithKey(input: {
    currentDeviceKey: string;
    nextDeviceKey: string;
  }): Promise<DeviceCredentialRotated> {
    if (!input.nextDeviceKey) throw new DeviceTrustError('DEVICE_CREDENTIAL_MISSING');
    if (!input.currentDeviceKey) throw new DeviceTrustError('DEVICE_AUTH_REQUIRED', 401);
    const effective = await this.effectiveTrustNow(this.pool);
    const active = (
      await this.pool.query<{
        device_id: string;
        generation: number;
        expires_at: Date | string | null;
        account_id: string;
      }>(
        `SELECT g.device_id,g.generation,g.expires_at,d.account_id
           FROM identity_device_credential_generations g
           JOIN identity_login_devices d ON d.id=g.device_id AND d.blocked_at IS NULL
           JOIN identity_accounts a ON a.id=d.account_id AND a.status='active' AND a.authentication_mode='account'
          WHERE g.key_hash=$1 AND g.retired_at IS NULL`,
        [this.identityCrypto.sha256Hex(input.currentDeviceKey)]
      )
    ).rows[0];
    if (!active) throw new DeviceTrustError('DEVICE_AUTH_REQUIRED', 401);
    const expiresAt = isoOfNullable(active.expires_at);
    if (expiresAt !== null && expiresAt <= effective)
      throw new DeviceTrustError('DEVICE_CREDENTIAL_EXPIRED', 401);
    return this.swapDeviceCredential({
      accountId: String(active.account_id),
      deviceId: String(active.device_id),
      retiredGeneration: Number(active.generation),
      nextDeviceKey: input.nextDeviceKey,
      effective
    });
  }

  /** The one atomic generation swap both rotation proofs share. */
  private async swapDeviceCredential(input: {
    accountId: string;
    deviceId: string;
    retiredGeneration: number;
    nextDeviceKey: string;
    effective?: string;
  }): Promise<DeviceCredentialRotated> {
    const effective = input.effective ?? (await this.effectiveTrustNow(this.pool));
    const { accountId, deviceId, retiredGeneration } = input;
    const keyHash = this.identityCrypto.sha256Hex(input.nextDeviceKey);
    try {
      await this.withTransaction(async (client) => {
        await this.bumpTrustFloor(client, effective);
        // Retire exactly the pre-read generation; a concurrent rotation makes
        // this guard miss and aborts the whole transaction.
        const retired = await client.query(
          'UPDATE identity_device_credential_generations SET retired_at=$1 WHERE device_id=$2 AND generation=$3 AND retired_at IS NULL',
          [effective, deviceId, retiredGeneration]
        );
        if ((retired.rowCount ?? 0) !== 1) throw new PgCompareAndSwapMiss();
        await client.query(
          `INSERT INTO identity_device_credential_generations
             (id,device_id,generation,key_hash,issued_at,expires_at,issued_via,retired_at)
           VALUES ($1,$2,$3,$4,$5,NULL,'rotation',NULL)`,
          [newEntityId(), deviceId, retiredGeneration + 1, keyHash, effective]
        );
        // Keep the devices row in sync as the active-generation holder;
        // sessions are deliberately untouched (I15).
        const synced = await client.query(
          'UPDATE identity_login_devices SET key_hash=$1,last_seen_at=$2 WHERE id=$3 AND blocked_at IS NULL',
          [keyHash, effective, deviceId]
        );
        if ((synced.rowCount ?? 0) !== 1) throw new DeviceTrustError('DEVICE_NOT_FOUND', 404);
        await this.audit(client, {
          actorKind: 'account',
          actorSubjectId: accountId,
          action: 'account.device.credential.rotate',
          resourceType: 'login_device',
          resourceId: deviceId,
          payload: { retiredGeneration, generation: retiredGeneration + 1 },
          at: effective
        });
      });
    } catch (error) {
      if (
        isPgUniqueViolation(error, 'identity_device_credential_generations') ||
        isPgUniqueViolation(error, 'identity_login_devices')
      ) {
        // No key hash is ever reusable, including a retired one.
        throw new DeviceTrustError('DEVICE_KEY_ALREADY_BOUND');
      }
      if (isCompareAndSwapFailure(error)) throw new DeviceTrustError('DEVICE_CREDENTIAL_MISSING');
      throw error;
    }
    return {
      deviceId,
      generation: retiredGeneration + 1,
      retiredGeneration,
      // Rotation issues no deadline — see PairingConsumed.expiresAt.
      expiresAt: null
    };
  }

  async deviceCredentialStatus(input: {
    deviceKey: string;
  }): Promise<DeviceCredentialStatus | null> {
    const effective = await this.effectiveTrustNow(this.pool);
    const row = (
      await this.pool.query<{
        device_id: string;
        generation: number;
        expires_at: Date | string | null;
        account_id: string;
        blocked_at: Date | string | null;
      }>(
        `SELECT g.device_id,g.generation,g.expires_at,d.account_id,d.blocked_at
         FROM identity_device_credential_generations g
         JOIN identity_login_devices d ON d.id=g.device_id
         WHERE g.key_hash=$1 AND g.retired_at IS NULL`,
        [this.identityCrypto.sha256Hex(input.deviceKey)]
      )
    ).rows[0];
    if (!row) return null;
    const deviceId = String(row.device_id);
    const accountId = String(row.account_id);
    if (row.blocked_at) return { state: 'blocked', deviceId, accountId };
    const expiresAt = isoOfNullable(row.expires_at);
    if (expiresAt && expiresAt <= effective) {
      return {
        state: 'expired',
        deviceId,
        accountId,
        generation: Number(row.generation),
        expiresAt
      };
    }
    return {
      state: 'eligible',
      deviceId,
      accountId,
      generation: Number(row.generation),
      expiresAt
    };
  }

  // ---- DeviceAuthorizationPort (EC-03/EC-06 authorization plane) ---------
  //
  // Same authority order as the SQLite twin: credential first, then the
  // cache. The join requires an active account principal, unblocked device
  // and an unretired generation; every deadline comparison uses floored time.

  private async credentialState(
    deviceKey: string,
    effective: string,
    executor: PgExecutor = this.pool
  ): Promise<PgCredentialState> {
    const row = (
      await executor.query<{
        device_id: string;
        generation: number;
        expires_at: Date | string | null;
        account_id: string;
        blocked_at: Date | string | null;
        owner_user_id: string | null;
      }>(
        `SELECT g.device_id,g.generation,g.expires_at,d.account_id,d.blocked_at,a.owner_user_id
           FROM identity_device_credential_generations g
           JOIN identity_login_devices d ON d.id=g.device_id
           JOIN identity_accounts a ON a.id=d.account_id AND a.status='active' AND a.authentication_mode='account'
          WHERE g.key_hash=$1 AND g.retired_at IS NULL`,
        [this.identityCrypto.sha256Hex(deviceKey)]
      )
    ).rows[0];
    if (!row) return { state: 'unknown' };
    if (row.blocked_at) return { state: 'blocked' };
    const expiresAt = isoOfNullable(row.expires_at);
    if (expiresAt !== null && expiresAt <= effective) return { state: 'expired' };
    return {
      state: 'valid',
      deviceId: String(row.device_id),
      accountId: String(row.account_id),
      ownerUserId: row.owner_user_id === null ? null : String(row.owner_user_id),
      generation: Number(row.generation),
      expiresAt
    };
  }

  async resolveDevicePrincipal(input: {
    deviceKey: string;
  }): Promise<DeviceAuthorizationPrincipal | null> {
    const db = pgExecutor(this.pool);
    const effective = await this.effectiveTrustNow(db);
    const credential = await this.credentialState(input.deviceKey, effective, db);
    if (credential.state !== 'valid') return null;
    return {
      deviceId: credential.deviceId,
      accountId: credential.accountId,
      ownerUserId: credential.ownerUserId,
      generation: credential.generation,
      expiresAt: credential.expiresAt
    };
  }

  async explainDeviceCredential(input: {
    deviceKey: string;
  }): Promise<DeviceCredentialDenial | null> {
    const effective = await this.effectiveTrustNow(this.pool);
    const credential = await this.credentialState(input.deviceKey, effective);
    if (credential.state === 'valid') return null;
    if (credential.state === 'blocked') return 'credential_blocked';
    if (credential.state === 'expired') return 'credential_expired';
    return 'unknown_credential';
  }

  async cacheAuthorization(input: {
    deviceKey: string;
    scopeKey: string;
    decision: CachedAuthorizationDecision;
    authorityTtlMs?: number;
  }): Promise<AuthorizationCacheSeed> {
    const effective = await this.effectiveTrustNow(this.pool);
    const credential = await this.credentialState(input.deviceKey, effective);
    if (credential.state === 'unknown') return { stored: false, cause: 'unknown_credential' };
    if (credential.state === 'blocked') return { stored: false, cause: 'credential_blocked' };
    if (credential.state === 'expired') return { stored: false, cause: 'credential_expired' };
    const ttl = Math.min(input.authorityTtlMs ?? Number.MAX_SAFE_INTEGER, this.cacheTtlMs);
    // The hard deadline shrinks to the credential's own deadline when that
    // comes sooner — offline grace never outlives the credential (I05).
    const deadline = Date.parse(effective) + ttl;
    const expiresAt = new Date(
      credential.expiresAt ? Math.min(deadline, Date.parse(credential.expiresAt)) : deadline
    ).toISOString();
    await this.withTransaction(async (client) => {
      await this.bumpTrustFloor(client, effective);
      await client.query(
        `INSERT INTO identity_device_authorization_cache
           (id,device_id,scope_key,allowed,reason,issued_at,expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (device_id,scope_key) DO UPDATE SET
           allowed=EXCLUDED.allowed,reason=EXCLUDED.reason,
           issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at`,
        [
          newEntityId(),
          credential.deviceId,
          input.scopeKey,
          input.decision.allowed,
          input.decision.reason,
          effective,
          expiresAt
        ]
      );
    });
    return { stored: true, expiresAt };
  }

  async cachedAuthorization(input: {
    deviceKey: string;
    scopeKey: string;
  }): Promise<AuthorizationCacheLookup> {
    const effective = await this.effectiveTrustNow(this.pool);
    // Credential first: a dead credential is a miss even with a live entry,
    // so revocation/rotation/merge beat the cache with no extra write.
    const credential = await this.credentialState(input.deviceKey, effective);
    if (credential.state === 'unknown') return { hit: false, cause: 'unknown_credential' };
    if (credential.state === 'blocked') return { hit: false, cause: 'credential_blocked' };
    if (credential.state === 'expired') return { hit: false, cause: 'credential_expired' };
    const row = (
      await this.pool.query<{ allowed: boolean; reason: string; expires_at: Date | string }>(
        'SELECT allowed,reason,expires_at FROM identity_device_authorization_cache WHERE device_id=$1 AND scope_key=$2',
        [credential.deviceId, input.scopeKey]
      )
    ).rows[0];
    if (!row) return { hit: false, cause: 'no_entry' };
    const expiresAt = isoOf(row.expires_at);
    if (expiresAt <= effective) {
      // Housekeeping in the same breath as the miss: the stale row goes away.
      await this.pool.query(
        'DELETE FROM identity_device_authorization_cache WHERE device_id=$1 AND scope_key=$2',
        [credential.deviceId, input.scopeKey]
      );
      return { hit: false, cause: 'entry_expired' };
    }
    return {
      hit: true,
      decision: { allowed: row.allowed === true, reason: String(row.reason) },
      accountId: credential.accountId,
      expiresAt
    };
  }

  async leaseDeviceConnection(input: {
    token: string;
    connectionId: string;
    /** Route-decided origin fact of the leasing request (what the transport
     * layer trusts — never parsed here); recorded as source='lease'. */
    observedBaseUrl?: string;
  }): Promise<boolean> {
    let session: DeviceSessionRow;
    try {
      session = await this.deviceSession(this.pool, input.token);
    } catch (error) {
      // Only an unauthenticated caller yields false; owner/storage failures
      // propagate instead of masquerading as an auth denial.
      if (error instanceof DeviceTrustError && error.code === 'DEVICE_AUTH_REQUIRED') return false;
      throw error;
    }
    const deviceId = session.device_id;
    // Validate BEFORE the lease transaction: a malformed observation must not
    // fail the lease renewal itself.
    const observedEndpoint =
      input.observedBaseUrl === undefined ? null : validateEndpointBaseUrl(input.observedBaseUrl);
    const effective = await this.effectiveTrustNow(this.pool);
    const effectiveMs = Date.parse(effective);
    const expiresAt = new Date(effectiveMs + this.leaseTtlMs).toISOString();
    return this.withTransaction(async (client) => {
      const leased = await client.query(
        `INSERT INTO identity_device_connections(id,device_id,expires_at) VALUES ($1,$2,$3)
         ON CONFLICT (id) DO UPDATE SET device_id=EXCLUDED.device_id,expires_at=EXCLUDED.expires_at
         WHERE identity_device_connections.device_id=EXCLUDED.device_id`,
        [input.connectionId, deviceId, expiresAt]
      );
      await client.query(
        'UPDATE identity_login_devices SET last_seen_at=$1 WHERE id=$2 AND last_seen_at<$3',
        [effective, deviceId, new Date(effectiveMs - this.touchIntervalMs).toISOString()]
      );
      await this.bumpTrustFloor(client, effective);
      // Lease-time learning refreshes the routing fact for the ALREADY
      // authenticated device. Same audit vocabulary as every learn path.
      if (observedEndpoint !== null) {
        await client.query(
          `INSERT INTO identity_device_endpoints(device_id,base_url,learned_at,source)
           VALUES ($1,$2,$3,'lease')
           ON CONFLICT (device_id) DO UPDATE SET
             base_url=EXCLUDED.base_url,learned_at=EXCLUDED.learned_at,source=EXCLUDED.source`,
          [deviceId, observedEndpoint, effective]
        );
        await this.audit(client, {
          actorKind: 'account',
          actorSubjectId: session.account_id,
          action: 'account.device.endpoint',
          resourceType: 'login_device',
          resourceId: deviceId,
          payload: { source: 'lease', baseUrl: observedEndpoint },
          at: effective
        });
      }
      return (leased.rowCount ?? 0) > 0;
    });
  }

  async releaseDeviceConnection(connectionId: string, token?: string): Promise<void> {
    const session = token === undefined ? null : await this.deviceSession(this.pool, token);
    const effective = await this.effectiveTrustNow(this.pool);
    await this.pool.query(
      session === null
        ? 'DELETE FROM identity_device_connections WHERE id=$1 OR expires_at<=$2'
        : 'DELETE FROM identity_device_connections WHERE (id=$1 AND device_id=$2) OR expires_at<=$3',
      session === null ? [connectionId, effective] : [connectionId, session.device_id, effective]
    );
  }

  /** Presentation label from the pairing-time user agent; never an address. */
  private static peerView(
    deviceId: string,
    userAgent: string | null
  ): DeviceConnectionView['peer'] {
    // Unknown agents fall back to a truncated device id: every unnamed device
    // stays distinguishable without inventing a name.
    const fallback = `Device ${deviceId.slice(0, 8)}`;
    if (!userAgent) return { kind: 'desktop', label: fallback };
    const ua = userAgent;
    const mobile = /Mobile|Android|iPhone|iPad|iPod/i.test(ua);
    const web = /Mozilla|Chrome\/|Safari\/|Firefox\/|Edg\//i.test(ua);
    const kind: DeviceConnectionView['peer']['kind'] = mobile ? 'mobile' : web ? 'web' : 'desktop';
    const label = ua.replace(/\s+/g, ' ').trim().slice(0, 40) || fallback;
    return { kind, label };
  }

  async listDevices(input: { token: string }): Promise<readonly DeviceConnectionView[]> {
    const { account_id } = await this.deviceSession(this.pool, input.token);
    // Effective (anti-rollback) clock: a rolled-back wall clock must not
    // resurrect `pending` from a stale last_seen (H14 discipline).
    const effective = await this.effectiveTrustNow(this.pool);
    const pendingFloor = new Date(Date.parse(effective) - this.presenceWindowMs).toISOString();
    const devices = (
      await this.pool.query<DeviceListRow>(
        `SELECT d.id,d.user_agent,d.first_login_at,d.last_seen_at,d.blocked_at,
                (SELECT MAX(c.expires_at) FROM identity_device_connections c
                  WHERE c.device_id=d.id AND c.expires_at>$2) AS lease_expires_at,
                (SELECT MAX(g.generation) FROM identity_device_credential_generations g
                  WHERE g.device_id=d.id AND g.retired_at IS NULL) AS generation
           FROM identity_login_devices d
          WHERE d.account_id=$1
          ORDER BY d.first_login_at,d.id`,
        [account_id, effective]
      )
    ).rows;
    const views: DeviceConnectionView[] = [];
    for (const device of devices) {
      const id = String(device.id);
      const lastSeenAt = isoOf(device.last_seen_at);
      const leaseExpiresAt = isoOfNullable(device.lease_expires_at);
      const blocked = device.blocked_at !== null && device.blocked_at !== undefined;
      const status: DeviceConnectionView['status'] = blocked
        ? 'revoked'
        : leaseExpiresAt !== null
          ? 'active'
          : lastSeenAt > pendingFloor
            ? 'pending'
            : 'expired';
      views.push({
        id,
        status,
        credentialGeneration: Number(device.generation ?? 0),
        peer: PgDeviceTrustStore.peerView(
          id,
          device.user_agent === null || device.user_agent === undefined
            ? null
            : String(device.user_agent)
        ),
        establishedAt: isoOf(device.first_login_at),
        lastSeenAt,
        // Only an active status carries a lease promise; a revoked row never
        // reports one (the block wins over any lingering lease).
        expiresAt: status === 'active' ? leaseExpiresAt : null
      });
    }
    return views;
  }

  async setDeviceEndpoint(input: {
    token: string;
    deviceId: string;
    baseUrl: string | null;
  }): Promise<void> {
    const session = await this.deviceSession(this.pool, input.token);
    // Normalize (or clear) BEFORE any durable write; a malformed base never
    // reaches the registry.
    const baseUrl = input.baseUrl === null ? null : validateEndpointBaseUrl(input.baseUrl);
    const effective = await this.effectiveTrustNow(this.pool);
    await this.withTransaction(async (client) => {
      await this.bumpTrustFloor(client, effective);
      // Ownership pre-check inside the transaction: a foreign device is
      // indistinguishable from a missing one — no cross-account existence
      // leak (I07) — and the DELETE+INSERT then run only on proven-own rows.
      const owned = (
        await client.query<{ id: string }>(
          'SELECT id FROM identity_login_devices WHERE id=$1 AND account_id=$2 FOR UPDATE',
          [input.deviceId, session.account_id]
        )
      ).rows[0];
      if (!owned) throw new DeviceTrustError('DEVICE_NOT_FOUND', 404);
      await client.query('DELETE FROM identity_device_endpoints WHERE device_id=$1', [
        input.deviceId
      ]);
      if (baseUrl !== null) {
        await client.query(
          "INSERT INTO identity_device_endpoints(device_id,base_url,learned_at,source) VALUES ($1,$2,$3,'operator')",
          [input.deviceId, baseUrl, effective]
        );
      }
      await this.audit(client, {
        actorKind: 'account',
        actorSubjectId: session.account_id,
        action: 'account.device.endpoint',
        resourceType: 'login_device',
        resourceId: input.deviceId,
        payload: baseUrl === null ? { cleared: true } : { source: 'operator', baseUrl },
        at: effective
      });
    });
  }

  async endpointOf(deviceId: string): Promise<DeviceEndpoint | null> {
    const effective = await this.effectiveTrustNow(this.pool);
    const row = (
      await this.pool.query<{ base_url: string; learned_at: Date | string; source: string }>(
        `SELECT e.base_url,e.learned_at,e.source
         FROM identity_device_endpoints e
         JOIN identity_login_devices d ON d.id=e.device_id AND d.blocked_at IS NULL
         WHERE e.device_id=$1
           AND EXISTS (
             SELECT 1 FROM identity_device_credential_generations g
             WHERE g.device_id=e.device_id AND g.retired_at IS NULL
               AND (g.expires_at IS NULL OR g.expires_at>$2)
           )`,
        [deviceId, effective]
      )
    ).rows[0];
    if (!row) return null;
    return {
      baseUrl: String(row.base_url),
      learnedAt: Date.parse(isoOf(row.learned_at)),
      source: String(row.source) as DeviceEndpoint['source']
    };
  }

  // ---- Outbound credential registry (batch 8, 03b) -----------------------
  //
  // Writes are host-level: they mirror a remote success the trusted
  // composition just observed, so there is no presented proof to derive an
  // account from — audit rows land as actor_kind='host' with no subject,
  // exactly because the ACTOR is the owner host as pairing consumer.

  private requireOutboundSealer(): OutboundCredentialSealer {
    if (!this.sealerOption) throw new DeviceTrustError('OUTBOUND_SECRETS_UNAVAILABLE', 409);
    return this.sealerOption;
  }

  /**
   * Migration entry-point readiness: an INJECTED sealer is not a USABLE
   * keyring. Both migration paths can legitimately scan zero rows to touch,
   * yet a locked/missing host ring must still surface the capability refusal
   * instead of a zero-row "success".
   */
  private async requireReadyOutboundSealer(): Promise<OutboundCredentialSealer> {
    const sealer = this.requireOutboundSealer();
    try {
      await sealer.activeKeyId();
    } catch (error) {
      PgDeviceTrustStore.sealerFailure(error);
    }
    return sealer;
  }

  private static outboundAad(targetScope: string): Uint8Array {
    return new TextEncoder().encode(`identity_outbound_target_credentials:v1:${targetScope}`);
  }

  private static sealerFailure(error: unknown): never {
    const code =
      typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
    if (code === 'secret_decrypt_failed' || code === 'secret_ciphertext_malformed') {
      throw new DeviceTrustError('OUTBOUND_CREDENTIAL_UNREADABLE', 409);
    }
    // locked/missing/unsupported/unavailable/shape — and anything unexpected:
    // the credential is unusable either way, and the failure stays typed.
    throw new DeviceTrustError('OUTBOUND_SECRETS_UNAVAILABLE', 409);
  }

  private async sealOutboundKey(
    targetScope: string,
    deviceKey: string
  ): Promise<{ ciphertext: string; keyKeyId: string }> {
    const sealer = this.requireOutboundSealer();
    try {
      const keyKeyId = await sealer.activeKeyId();
      const ciphertext = await sealer.seal(deviceKey, PgDeviceTrustStore.outboundAad(targetScope));
      return { ciphertext, keyKeyId };
    } catch (error) {
      // Explicit return of the never-typed mapper: no reliance on
      // unreachability analysis for the function's ending return.
      return PgDeviceTrustStore.sealerFailure(error);
    }
  }

  private async unsealOutboundKey(targetScope: string, ciphertext: string): Promise<string> {
    const sealer = this.requireOutboundSealer();
    try {
      return await sealer.unseal(ciphertext, PgDeviceTrustStore.outboundAad(targetScope));
    } catch (error) {
      return PgDeviceTrustStore.sealerFailure(error);
    }
  }

  /** Rotation-window re-seal: unseal under whichever ring slot authenticates,
   * then seal under the ACTIVE slot, AAD unchanged. */
  private async resealOutboundKey(
    targetScope: string,
    ciphertext: string
  ): Promise<{ ciphertext: string; keyKeyId: string }> {
    const plaintext = await this.unsealOutboundKey(targetScope, ciphertext);
    return this.sealOutboundKey(targetScope, plaintext);
  }

  async recordOutboundCredential(
    input: OutboundCredentialRecordInput
  ): Promise<OutboundTargetCredential> {
    const targetScope = validateOutboundScope(input.targetScope);
    if (!input.deviceKey) throw new DeviceTrustError('DEVICE_CREDENTIAL_MISSING');
    const generation = canonicalOutboundGeneration(input.generation);
    const expiresAt = normalizeOutboundExpiry(input.expiresAt ?? null);
    const baseUrl = validateEndpointBaseUrl(input.baseUrl);
    if (!input.targetTenantId) throw new DeviceTrustError('OUTBOUND_RECORD_INVALID', 400);
    if (
      input.accountLink &&
      ![input.accountLink.linkId, input.accountLink.accountId, input.accountLink.deviceId].every(
        (value) => typeof value === 'string' && value.length > 0
      )
    )
      throw new DeviceTrustError('OUTBOUND_RECORD_INVALID', 400);
    // Seal BEFORE any durable write: a keyring refusal leaves zero trace
    // behind, and the row never holds plaintext even momentarily.
    const sealed = await this.sealOutboundKey(targetScope, input.deviceKey);
    const effective = await this.effectiveTrustNow(this.pool);
    await this.withTransaction(async (client) => {
      await this.bumpTrustFloor(client, effective);
      await client.query(
        `INSERT INTO identity_outbound_target_credentials
           (target_scope,device_key,key_key_id,generation,expires_at,base_url,target_tenant_id,learned_at,updated_at,account_link_id,account_id,device_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11)
         ON CONFLICT (target_scope) DO UPDATE SET
           device_key=EXCLUDED.device_key,
           key_key_id=EXCLUDED.key_key_id,
           generation=EXCLUDED.generation,
           expires_at=EXCLUDED.expires_at,
           base_url=EXCLUDED.base_url,
           target_tenant_id=EXCLUDED.target_tenant_id,
           learned_at=EXCLUDED.learned_at,
           updated_at=EXCLUDED.updated_at,
           account_link_id=EXCLUDED.account_link_id,account_id=EXCLUDED.account_id,device_id=EXCLUDED.device_id`,
        [
          targetScope,
          sealed.ciphertext,
          sealed.keyKeyId,
          generation,
          expiresAt,
          baseUrl,
          input.targetTenantId,
          effective,
          input.accountLink?.linkId ?? null,
          input.accountLink?.accountId ?? null,
          input.accountLink?.deviceId ?? null
        ]
      );
      await this.audit(client, {
        actorKind: 'host',
        actorSubjectId: null,
        action: 'account.outbound_credential.record',
        resourceType: 'outbound_credential',
        resourceId: targetScope,
        payload: { generation, baseUrl, targetTenantId: input.targetTenantId, expiresAt },
        at: effective
      });
    });
    return {
      targetScope,
      deviceKey: input.deviceKey,
      generation,
      expiresAt,
      baseUrl,
      targetTenantId: input.targetTenantId,
      ...(input.accountLink
        ? {
            accountLink: {
              linkId: input.accountLink.linkId,
              accountId: input.accountLink.accountId,
              deviceId: input.accountLink.deviceId
            }
          }
        : {}),
      learnedAt: Date.parse(effective),
      updatedAt: Date.parse(effective)
    };
  }

  async rotateOutboundCredential(
    input: OutboundCredentialRotateInput
  ): Promise<OutboundTargetCredential> {
    const targetScope = validateOutboundScope(input.targetScope);
    if (!input.deviceKey) throw new DeviceTrustError('DEVICE_CREDENTIAL_MISSING');
    const generation = canonicalOutboundGeneration(input.generation);
    const expiresAt = normalizeOutboundExpiry(input.expiresAt ?? null);
    const sealed = await this.sealOutboundKey(targetScope, input.deviceKey);
    const effective = await this.effectiveTrustNow(this.pool);
    return this.withTransaction(async (client) => {
      // Enrollment facts are read inside the transaction: rotate only advances
      // the credential, never re-learns where the target lives or who it
      // tenants — and an unregistered target is fail-closed.
      const existing = (
        await client.query<OutboundRow>(
          'SELECT * FROM identity_outbound_target_credentials WHERE target_scope=$1 FOR UPDATE',
          [targetScope]
        )
      ).rows[0];
      if (!existing) throw new DeviceTrustError('OUTBOUND_NOT_REGISTERED', 404);
      if (!existing.key_key_id) throw new DeviceTrustError('OUTBOUND_CREDENTIAL_UNSEALED', 409);
      assertOutboundRotationSnapshot(input, {
        targetScope,
        deviceKey: await this.unsealOutboundKey(targetScope, String(existing.device_key)),
        generation: Number(existing.generation),
        expiresAt: isoOfNullable(existing.expires_at),
        baseUrl: String(existing.base_url),
        targetTenantId: String(existing.target_tenant_id),
        learnedAt: Date.parse(isoOf(existing.learned_at)),
        updatedAt: Date.parse(isoOf(existing.updated_at)),
        ...(existing.account_link_id && existing.account_id && existing.device_id
          ? {
              accountLink: {
                linkId: String(existing.account_link_id),
                accountId: String(existing.account_id),
                deviceId: String(existing.device_id)
              }
            }
          : {})
      });
      await this.bumpTrustFloor(client, effective);
      const updated = await client.query(
        'UPDATE identity_outbound_target_credentials SET device_key=$1,key_key_id=$2,generation=$3,expires_at=$4,updated_at=$5 WHERE target_scope=$6',
        [sealed.ciphertext, sealed.keyKeyId, generation, expiresAt, effective, targetScope]
      );
      if ((updated.rowCount ?? 0) !== 1) throw new PgCompareAndSwapMiss();
      await this.audit(client, {
        actorKind: 'host',
        actorSubjectId: null,
        action: 'account.outbound_credential.rotate',
        resourceType: 'outbound_credential',
        resourceId: targetScope,
        payload: { generation, expiresAt },
        at: effective
      });
      return {
        targetScope,
        deviceKey: input.deviceKey,
        generation,
        expiresAt,
        baseUrl: String(existing.base_url),
        targetTenantId: String(existing.target_tenant_id),
        ...(existing.account_link_id && existing.account_id && existing.device_id
          ? {
              accountLink: {
                linkId: String(existing.account_link_id),
                accountId: String(existing.account_id),
                deviceId: String(existing.device_id)
              }
            }
          : {}),
        learnedAt: Date.parse(isoOf(existing.learned_at)),
        updatedAt: Date.parse(effective)
      };
    });
  }

  async forgetOutboundCredential(targetScope: string): Promise<void> {
    const scope = validateOutboundScope(targetScope);
    const effective = await this.effectiveTrustNow(this.pool);
    await this.withTransaction(async (client) => {
      const existing = (
        await client.query<{ generation: string | number }>(
          'SELECT generation FROM identity_outbound_target_credentials WHERE target_scope=$1 FOR UPDATE',
          [scope]
        )
      ).rows[0];
      // Idempotent by contract: nothing on record, nothing to revoke.
      if (!existing) return;
      await this.bumpTrustFloor(client, effective);
      await client.query('DELETE FROM identity_outbound_target_credentials WHERE target_scope=$1', [
        scope
      ]);
      await this.audit(client, {
        actorKind: 'host',
        actorSubjectId: null,
        action: 'account.outbound_credential.forget',
        resourceType: 'outbound_credential',
        resourceId: scope,
        payload: { generation: canonicalGenerationOf(existing.generation) },
        at: effective
      });
    });
  }

  async outboundCredentialOf(targetScope: string): Promise<OutboundCredentialLookup | null> {
    const effective = await this.effectiveTrustNow(this.pool);
    const row = (
      await this.pool.query<OutboundRow>(
        'SELECT device_key,key_key_id,generation,expires_at,base_url,target_tenant_id,learned_at,updated_at,account_link_id,account_id,device_id FROM identity_outbound_target_credentials WHERE target_scope=$1',
        [targetScope]
      )
    ).rows[0];
    if (!row) return null;
    const expiresAt = isoOfNullable(row.expires_at);
    // Floored-time judgement lives HERE (H14): the row stays on disk answering
    // `unavailable`, so a rolled-back clock cannot revive the deadline and a
    // later rotation can still recover the enrollment.
    if (expiresAt !== null && expiresAt <= effective) {
      return { kind: 'unavailable', reason: '该目标凭据已过离线硬期限，需轮换后恢复。' };
    }
    // Sealed-at-rest discipline (P1 repair): a row without a keyring id is
    // legacy plaintext and must not be handed out as if it were sealed; a
    // blob that fails authentication refuses loudly. Neither path falls back
    // to plaintext.
    const keyKeyId =
      row.key_key_id === null || row.key_key_id === undefined ? null : String(row.key_key_id);
    if (keyKeyId === null) throw new DeviceTrustError('OUTBOUND_CREDENTIAL_UNSEALED', 409);
    const deviceKey = await this.unsealOutboundKey(targetScope, String(row.device_key));
    return {
      kind: 'ok',
      targetScope,
      deviceKey,
      generation: canonicalGenerationOf(row.generation),
      expiresAt,
      baseUrl: String(row.base_url),
      targetTenantId: String(row.target_tenant_id),
      ...(row.account_link_id && row.account_id && row.device_id
        ? {
            accountLink: {
              linkId: String(row.account_link_id),
              accountId: String(row.account_id),
              deviceId: String(row.device_id)
            }
          }
        : {}),
      learnedAt: Date.parse(isoOf(row.learned_at)),
      updatedAt: Date.parse(isoOf(row.updated_at))
    };
  }

  async endpointFor(targetScope: string): Promise<OutboundEnrollmentEndpoint | null> {
    // Second read face over the same row: plain enrollment FACTS,
    // credential-availability-agnostic. No proof derivation, no clock
    // dependency; unknown scope is total null.
    const row = (
      await this.pool.query<{ base_url: string; target_tenant_id: string }>(
        'SELECT base_url,target_tenant_id FROM identity_outbound_target_credentials WHERE target_scope=$1',
        [targetScope]
      )
    ).rows[0];
    if (!row) return null;
    return { baseUrl: String(row.base_url), tenantId: String(row.target_tenant_id) };
  }

  // ---- Sealing migration + keyring rotation (P1 repair) -------------------

  async sealLegacyOutboundCredentials(): Promise<OutboundSealMigrationResult> {
    // Fail fast (even on an empty table) when the host has no USABLE keyring.
    await this.requireReadyOutboundSealer();
    // No trust-floor bump: sealing changes provenance, not generation/expiry.
    const effective = await this.effectiveTrustNow(this.pool);
    const totalRow = (
      await this.pool.query<{ n: string }>(
        'SELECT COUNT(*) AS n FROM identity_outbound_target_credentials'
      )
    ).rows[0];
    const legacy = (
      await this.pool.query<{
        target_scope: string;
        device_key: string;
        generation: string | number;
      }>(
        'SELECT target_scope,device_key,generation FROM identity_outbound_target_credentials WHERE key_key_id IS NULL'
      )
    ).rows;
    let sealed = 0;
    let alreadySealed = Number(totalRow?.n ?? 0) - legacy.length;
    for (const row of legacy) {
      const targetScope = String(row.target_scope);
      const material = await this.sealOutboundKey(targetScope, String(row.device_key));
      try {
        await this.withTransaction(async (client) => {
          // CAS on the legacy state: a concurrent migrator that wins the row
          // first makes this update a miss, never a double seal.
          const updated = await client.query(
            'UPDATE identity_outbound_target_credentials SET device_key=$1,key_key_id=$2 WHERE target_scope=$3 AND key_key_id IS NULL',
            [material.ciphertext, material.keyKeyId, targetScope]
          );
          if ((updated.rowCount ?? 0) !== 1) throw new PgCompareAndSwapMiss();
          await this.audit(client, {
            actorKind: 'host',
            actorSubjectId: null,
            action: 'account.outbound_credential.seal',
            resourceType: 'outbound_credential',
            resourceId: targetScope,
            payload: {
              keyKeyId: material.keyKeyId,
              generation: canonicalGenerationOf(row.generation)
            },
            at: effective
          });
        });
        sealed += 1;
      } catch (error) {
        // The row was sealed by another process between the scan and this
        // write (CAS miss): the postcondition holds, so count it as such.
        if (isCompareAndSwapFailure(error)) {
          alreadySealed += 1;
          continue;
        }
        throw error;
      }
    }
    return { sealed, alreadySealed };
  }

  async resealOutboundCredentials(): Promise<OutboundResealResult> {
    // Same fail-closed rule as the legacy migration: zero sealed rows is not
    // evidence that the host ring is usable.
    const sealer = await this.requireReadyOutboundSealer();
    const effective = await this.effectiveTrustNow(this.pool);
    const rows = (
      await this.pool.query<{
        target_scope: string;
        device_key: string;
        key_key_id: string;
        generation: string | number;
      }>(
        'SELECT target_scope,device_key,key_key_id,generation FROM identity_outbound_target_credentials WHERE key_key_id IS NOT NULL'
      )
    ).rows;
    let resealed = 0;
    let alreadyActive = 0;
    for (const row of rows) {
      const targetScope = String(row.target_scope);
      const aad = PgDeviceTrustStore.outboundAad(targetScope);
      const ciphertext = String(row.device_key);
      let underActive = false;
      if (sealer.sealedByActiveKey) {
        try {
          underActive = await sealer.sealedByActiveKey(ciphertext, aad);
        } catch (error) {
          PgDeviceTrustStore.sealerFailure(error);
        }
      }
      if (underActive) {
        alreadyActive += 1;
        continue;
      }
      const material = await this.resealOutboundKey(targetScope, ciphertext);
      try {
        await this.withTransaction(async (client) => {
          // CAS on the exact old blob: another run that already re-sealed this
          // row makes this a miss rather than a stale overwrite.
          const updated = await client.query(
            'UPDATE identity_outbound_target_credentials SET device_key=$1,key_key_id=$2 WHERE target_scope=$3 AND device_key=$4',
            [material.ciphertext, material.keyKeyId, targetScope, ciphertext]
          );
          if ((updated.rowCount ?? 0) !== 1) throw new PgCompareAndSwapMiss();
          await this.audit(client, {
            actorKind: 'host',
            actorSubjectId: null,
            action: 'account.outbound_credential.reseal',
            resourceType: 'outbound_credential',
            resourceId: targetScope,
            payload: {
              fromKeyId: String(row.key_key_id),
              toKeyId: material.keyKeyId,
              generation: canonicalGenerationOf(row.generation)
            },
            at: effective
          });
        });
        resealed += 1;
      } catch (error) {
        if (isCompareAndSwapFailure(error)) {
          alreadyActive += 1;
          continue;
        }
        throw error;
      }
    }
    return { resealed, alreadyActive };
  }
}
