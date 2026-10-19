import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { NodeCredentialClaims } from '@keeco/interaction-contracts';
import type { PairingStore, PairingChallengeRecord, StoredCredentialRecord } from './handshake.js';
import type { ControlPlaneSettlements } from './control-plane.js';

/**
 * PostgreSQL pairing/settlement persistence (WP10, design §14) — the durable
 * PairingStore and ControlPlaneSettlements behind migration 0264.
 *
 * consumeChallenge is a single DELETE … RETURNING: the database row is the
 * single-use gate, so two racing consumes can never both win (the memory
 * authority could only promise that within one process). The plaintext
 * credential secret never touches a row — the store receives `seal`/`open`
 * functions (composition wires SecretsBox) and persists only
 * base64(nonce||ct||tag) bound to the node id as AAD, so a swapped or edited
 * row fails authentication instead of yielding someone else's secret.
 */

export interface PgPairingSeal {
  /** Seal a credential secret for durable storage. */
  seal(nodeId: string, secret: string): string;
  /** Open a sealed secret; may throw on tamper (callers treat as unreadable). */
  open(nodeId: string, sealed: string): string;
}

export class PgPairingStore implements PairingStore {
  constructor(
    private readonly pool: Pool,
    private readonly sealFns: PgPairingSeal
  ) {}

  private async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async saveChallenge(record: PairingChallengeRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO interaction_node_pairings
         (id, code_digest, account_id, device_id, kinds, providers, authority_domain, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
      [
        'pairing_' + newEntityId(),
        record.digest,
        record.issue.accountId,
        record.issue.deviceId,
        JSON.stringify(record.issue.kinds),
        JSON.stringify(record.issue.providers),
        record.issue.authorityDomain,
        new Date(record.expiresMs),
        new Date()
      ]
    );
  }

  async consumeChallenge(digest: string): Promise<PairingChallengeRecord | null> {
    const result = await this.pool.query(
      `DELETE FROM interaction_node_pairings WHERE code_digest = $1 RETURNING *`,
      [digest]
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      digest: row.code_digest,
      expiresMs: new Date(row.expires_at).getTime(),
      issue: {
        accountId: row.account_id,
        deviceId: row.device_id,
        kinds: row.kinds,
        providers: row.providers,
        authorityDomain: row.authority_domain,
        // TTL was folded into expires_at at issue time; consumePairing only
        // compares expiresMs, so the original ttlMs value never round-trips.
        ttlMs: 0,
        now: new Date(row.created_at).getTime()
      }
    };
  }

  private mapCredential(row: QueryResultRow): StoredCredentialRecord {
    return {
      claims: {
        nodeId: row.node_id,
        accountId: row.account_id,
        deviceId: row.device_id,
        kinds: row.kinds,
        providers: row.providers,
        authorityDomain: row.authority_domain
      },
      secretDigest: row.secret_digest,
      revokedAt: row.revoked_at === null ? null : new Date(row.revoked_at).getTime(),
      revocationReason: row.revocation_reason
    };
  }

  async saveCredential(record: StoredCredentialRecord, secret: string): Promise<void> {
    const claims = record.claims;
    await this.pool.query(
      `INSERT INTO interaction_node_credentials
         (node_id, account_id, device_id, kinds, providers, authority_domain,
          secret_digest, sealed_secret, revoked_at, revocation_reason, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9, $10, $11, $11)
       ON CONFLICT (node_id) DO UPDATE SET
         account_id = EXCLUDED.account_id,
         device_id = EXCLUDED.device_id,
         kinds = EXCLUDED.kinds,
         providers = EXCLUDED.providers,
         authority_domain = EXCLUDED.authority_domain,
         secret_digest = EXCLUDED.secret_digest,
         sealed_secret = EXCLUDED.sealed_secret,
         revoked_at = EXCLUDED.revoked_at,
         revocation_reason = EXCLUDED.revocation_reason,
         updated_at = EXCLUDED.updated_at`,
      [
        claims.nodeId,
        claims.accountId,
        claims.deviceId,
        JSON.stringify(claims.kinds),
        JSON.stringify(claims.providers),
        claims.authorityDomain,
        record.secretDigest,
        this.sealFns.seal(claims.nodeId, secret),
        record.revokedAt === null ? null : new Date(record.revokedAt),
        record.revocationReason,
        new Date()
      ]
    );
  }

  async getCredential(nodeId: string): Promise<StoredCredentialRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM interaction_node_credentials WHERE node_id = $1',
      [nodeId]
    );
    return result.rows[0] === undefined ? null : this.mapCredential(result.rows[0]);
  }

  async updateCredential(
    nodeId: string,
    patch: {
      claims?: NodeCredentialClaims;
      revokedAt?: number | null;
      revocationReason?: string | null;
    }
  ): Promise<boolean> {
    return this.withTransaction(async (client) => {
      const locked = await client.query(
        'SELECT node_id FROM interaction_node_credentials WHERE node_id = $1 FOR UPDATE',
        [nodeId]
      );
      if (locked.rows.length === 0) return false;
      const claims = patch.claims;
      const result = await client.query(
        `UPDATE interaction_node_credentials SET
           account_id = COALESCE($2, account_id),
           device_id = COALESCE($3, device_id),
           kinds = COALESCE($4::jsonb, kinds),
           providers = COALESCE($5::jsonb, providers),
           authority_domain = COALESCE($6, authority_domain),
           revoked_at = COALESCE($7, revoked_at),
           revocation_reason = COALESCE($8, revocation_reason),
           updated_at = $9
         WHERE node_id = $1`,
        [
          nodeId,
          claims?.accountId ?? null,
          claims?.deviceId ?? null,
          claims === undefined ? null : JSON.stringify(claims.kinds),
          claims === undefined ? null : JSON.stringify(claims.providers),
          claims?.authorityDomain ?? null,
          patch.revokedAt === undefined || patch.revokedAt === null
            ? null
            : new Date(patch.revokedAt),
          patch.revocationReason ?? null,
          new Date()
        ]
      );
      return result.rowCount === 1;
    });
  }

  async listCredentialsByAccount(accountId: string): Promise<StoredCredentialRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM interaction_node_credentials WHERE account_id = $1 ORDER BY created_at',
      [accountId]
    );
    return result.rows.map((row) => this.mapCredential(row));
  }

  async listCredentials(): Promise<StoredCredentialRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM interaction_node_credentials ORDER BY created_at'
    );
    return result.rows.map((row) => this.mapCredential(row));
  }

  async openSealedSecret(nodeId: string): Promise<string | null> {
    const result = await this.pool.query(
      'SELECT sealed_secret FROM interaction_node_credentials WHERE node_id = $1',
      [nodeId]
    );
    const sealed = result.rows[0]?.sealed_secret;
    if (typeof sealed !== 'string') return null;
    return this.sealFns.open(nodeId, sealed);
  }
}

/**
 * Durable control-plane settlements: which invocations this control plane
 * already holds settled receipts for (§14 step 5). Restart-safe — a node's
 * reconnect resendSettled stream is cross-checked against the table, not
 * against whichever process happened to be alive.
 */
export class PgControlPlaneSettlements implements ControlPlaneSettlements {
  constructor(
    private readonly pool: Pool,
    private readonly authorityDomain: string
  ) {}

  async markSettled(invocationId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO interaction_node_settlements (authority_domain, invocation_id, settled_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (authority_domain, invocation_id) DO NOTHING`,
      [this.authorityDomain, invocationId, new Date()]
    );
  }

  async settledInvocationIds(): Promise<ReadonlySet<string>> {
    const result = await this.pool.query(
      'SELECT invocation_id FROM interaction_node_settlements WHERE authority_domain = $1',
      [this.authorityDomain]
    );
    return new Set(result.rows.map((row) => row.invocation_id as string));
  }
}
