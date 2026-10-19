/**
 * Cloud half of the T1 claim material (A01 ruling `a01-ruling-a02-g4-g5.md`
 * §一.1 / §二.3): a one-time, short-TTL claim token issued to a CLOUD account,
 * consumed by the DESKTOP over the 03b outbound credential seam before it may
 * import/authorize the claim.
 *
 * Frozen facts:
 * - shape `{ materialId, accountId, tenantId, token, attestation, issuedAt,
 *   expiresAt }`; token = 32 random bytes; PLAINTEXT EXISTS ONLY IN THE
 *   ISSUANCE RESPONSE (never logged, audited, exported); the cloud stores the
 *   SHA-256 hash only (reusing the identity session-token helpers — no new
 *   cryptographic authority).
 * - TTL `ACCOUNT_CLAIM_MATERIAL_TTL_MS = 600_000` (10 minutes).
 * - Device identity is `identity_login_devices.id` (= the
 *   `DeviceAuthorizationPrincipal.deviceId` the route derives from the
 *   presented device credential); the presented secret itself is NEVER stored.
 * - Consume: valid device credential ∧ material belongs to that device's
 *   owner account ∧ unexpired ⇒ atomically stamp `consumed_at`; a repeat by
 *   the SAME account + SAME device before expiry is an idempotent replay;
 *   expired / cross-account / cross-device / unknown ⇒ typed refusal.
 * - 0281 (`identity_account_claim_materials`) is A01-owned; this adapter never
 *   creates schema at runtime.
 */

import { timingSafeEqual } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { Pool } from 'pg';
import { newSessionToken } from './password.js';
import { hashSessionToken } from './store.js';

export const ACCOUNT_CLAIM_MATERIAL_TTL_MS = 600_000;

/** Constant-time hex comparison (equal-length SHA-256 hex always). */
const sameHash = (presented: string, stored: string): boolean => {
  const a = Buffer.from(presented, 'hex');
  const b = Buffer.from(stored, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};

export interface AccountClaimMaterial {
  materialId: string;
  accountId: string;
  tenantId: string;
  /** Plaintext — returned by `issue` and by nothing else. */
  token: string;
  attestation: string;
  issuedAt: string;
  expiresAt: string;
}

/** The material facts a consume response may carry (never the plaintext token). */
export type ConsumedAccountClaimMaterial = Omit<AccountClaimMaterial, 'token'>;

/**
 * Wire vocabulary frozen by A01 (consume ruling): token mismatch and missing
 * material are the SAME answer (no distinguishing oracle); cross-account and
 * cross-device are `invalid`; expiry is its own code so a client knows to
 * re-issue.
 */
export type AccountClaimMaterialRefusalReason =
  'claim_material_unknown' | 'claim_material_expired' | 'claim_material_invalid';

export type AccountClaimMaterialConsumption =
  | { kind: 'consumed' | 'replayed'; material: ConsumedAccountClaimMaterial }
  | { kind: 'refused'; reason: AccountClaimMaterialRefusalReason };

export class AccountClaimMaterialError extends Error {
  constructor(
    readonly code: 'claim_material_invalid' | 'claim_material_unavailable',
    readonly statusCode = code === 'claim_material_invalid' ? 400 : 503
  ) {
    super(code === 'claim_material_invalid' ? '认领材料参数无效。' : '认领材料存储不可用。');
    this.name = 'AccountClaimMaterialError';
  }
}

export interface AccountClaimMaterialStore {
  /**
   * Issue a fresh material for the caller's own cloud account. The returned
   * `token` must be handed to the caller ONCE and never persisted in plaintext.
   */
  issue(input: {
    accountId: string;
    tenantId: string;
    attestation: string;
  }): Promise<AccountClaimMaterial>;

  /**
   * Consume (or idempotently replay) one material as a device principal whose
   * owner account is `accountId`. The presented `token` is verified against the
   * stored hash — possession of the issued material, not knowledge of an id.
   */
  consume(input: {
    materialId: string;
    accountId: string;
    deviceId: string;
    token: string;
  }): Promise<AccountClaimMaterialConsumption>;
}

interface MaterialRow {
  id: string;
  account_id: string;
  tenant_id: string;
  token_hash: string;
  attestation: string;
  issued_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
  consumed_by_device_id: string | null;
}

const facts = (row: MaterialRow): ConsumedAccountClaimMaterial => ({
  materialId: row.id,
  accountId: row.account_id,
  tenantId: row.tenant_id,
  attestation: row.attestation,
  issuedAt: row.issued_at.toISOString(),
  expiresAt: row.expires_at.toISOString()
});

export class PgAccountClaimMaterialStore implements AccountClaimMaterialStore {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date()
  ) {}

  async issue(input: {
    accountId: string;
    tenantId: string;
    attestation: string;
  }): Promise<AccountClaimMaterial> {
    if (!input.accountId || !input.tenantId || !input.attestation) {
      throw new AccountClaimMaterialError('claim_material_invalid');
    }
    const materialId = newEntityId();
    const token = newSessionToken();
    const issuedAt = this.now();
    const expiresAt = new Date(issuedAt.getTime() + ACCOUNT_CLAIM_MATERIAL_TTL_MS);
    try {
      await this.pool.query(
        `INSERT INTO identity_account_claim_materials(
           id,account_id,tenant_id,token_hash,attestation,device_id,issued_at,expires_at)
         VALUES ($1,$2,$3,$4,$5,NULL,$6,$7)`,
        [
          materialId,
          input.accountId,
          input.tenantId,
          hashSessionToken(token),
          input.attestation,
          issuedAt.toISOString(),
          expiresAt.toISOString()
        ]
      );
    } catch (error) {
      throw error instanceof AccountClaimMaterialError
        ? error
        : new AccountClaimMaterialError('claim_material_unavailable');
    }
    return {
      materialId,
      accountId: input.accountId,
      tenantId: input.tenantId,
      token,
      attestation: input.attestation,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString()
    };
  }

  async consume(input: {
    materialId: string;
    accountId: string;
    deviceId: string;
    token: string;
  }): Promise<AccountClaimMaterialConsumption> {
    if (!input.materialId || !input.accountId || !input.deviceId || !input.token) {
      throw new AccountClaimMaterialError('claim_material_invalid');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query<MaterialRow>(
        `SELECT id,account_id,tenant_id,token_hash,attestation,issued_at,expires_at,
                consumed_at,consumed_by_device_id
           FROM identity_account_claim_materials WHERE id=$1 FOR UPDATE`,
        [input.materialId]
      );
      const row = selected.rows[0];
      const settle = async (
        outcome: AccountClaimMaterialConsumption
      ): Promise<AccountClaimMaterialConsumption> => {
        await client.query('COMMIT');
        return outcome;
      };
      if (!row) return settle({ kind: 'refused', reason: 'claim_material_unknown' });
      // Frozen decision order (A01, 2026-10-18): exists → unexpired →
      // device/account binding → token possession → atomic stamp.
      if (row.expires_at.getTime() <= this.now().getTime()) {
        return settle({ kind: 'refused', reason: 'claim_material_expired' });
      }
      if (row.account_id !== input.accountId) {
        return settle({ kind: 'refused', reason: 'claim_material_invalid' });
      }
      // Possession of the issued material, verified by hash — a wrong token
      // names no material at all (never a distinguishing oracle), even for
      // the same device replaying a real material.
      if (!sameHash(hashSessionToken(input.token), row.token_hash)) {
        return settle({ kind: 'refused', reason: 'claim_material_unknown' });
      }
      if (row.consumed_at !== null) {
        if (row.consumed_by_device_id === input.deviceId) {
          // Crash-window retry: the same account and device may re-read it.
          return settle({ kind: 'replayed', material: facts(row) });
        }
        return settle({ kind: 'refused', reason: 'claim_material_invalid' });
      }
      const stamped = await client.query(
        `UPDATE identity_account_claim_materials
            SET consumed_at=$1, consumed_by_device_id=$2
          WHERE id=$3 AND consumed_at IS NULL`,
        [this.now().toISOString(), input.deviceId, input.materialId]
      );
      if ((stamped.rowCount ?? 0) !== 1) {
        // Unreachable under FOR UPDATE; fail closed rather than guess.
        return settle({ kind: 'refused', reason: 'claim_material_invalid' });
      }
      return settle({ kind: 'consumed', material: facts(row) });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof AccountClaimMaterialError) throw error;
      throw new AccountClaimMaterialError('claim_material_unavailable');
    } finally {
      client.release();
    }
  }
}

/* ---------------------------------------------------------------------------
 * Route-side facts A01 maps (ruling §一.2 + §二.3):
 *   - issuance resolves the authenticated principal's accountId/tenantId; a
 *     principal without a bound account is 403 `claim_source_unbound`
 *     (A01-owned route, not this adapter);
 *   - consume resolves `DeviceTrustPort.resolveDevicePrincipal({ deviceKey })`
 *     from `Authorization: Bearer <deviceKey>` → `{ deviceId, accountId }`,
 *     then calls `consume` with exactly those facts;
 *   - refusal mapping is now one-to-one (adapter reason IS the wire code):
 *       unknown → 403 `claim_material_unknown` (also every token mismatch);
 *       invalid → 403 `claim_material_invalid` (cross-account / cross-device);
 *       expired → 403 `claim_material_expired`;
 *       storage failure → 503 `claim_material_unavailable`.
 * ------------------------------------------------------------------------- */
