import { createHash } from 'node:crypto';
import type { Pool, QueryResultRow } from 'pg';
import {
  lockProfile,
  type CompositionArtifactPin,
  type LockedProfile,
  type PublishedCompositionRole
} from './bundle.js';

export type { LockedProfile } from './bundle.js';

export type CompositionArtifactVerifier = (pin: CompositionArtifactPin) => Promise<void>;

/** Hash the retained bytes at preparation/publish time, not just the metadata row. */
export function compositionArtifactVerifier(source: {
  open(
    tenantId: string,
    artifactId: string
  ): Promise<{
    record: { digest: string | null; sizeBytes: number };
    stream: AsyncIterable<Uint8Array>;
  }>;
}): CompositionArtifactVerifier {
  return async (pin) => {
    const { record, stream } = await source.open(pin.tenantId, pin.artifactId);
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.byteLength;
      hash.update(chunk);
    }
    if (record.digest !== pin.digest) throw new Error(`Executable artifact ${pin.name} drifted`);
    if (`sha256:${hash.digest('hex')}` !== pin.digest || size !== record.sizeBytes)
      throw new Error(`Executable artifact ${pin.name} bytes changed`);
  };
}

/** The durable admission pointer. Zero means no composition has been published. */
export interface CompositionPublicationHead {
  readonly scope: string;
  readonly generation: number;
  readonly publicationId: string | null;
}

export type CompositionOwnerRole = PublishedCompositionRole;

export interface CompositionOwnerClaim {
  readonly scope: string;
  readonly publicationId: string;
  readonly ownerId: string;
  readonly role: CompositionOwnerRole;
  readonly fence: number;
  readonly leaseExpiresAt: Date;
}

export interface UnconfirmedCompositionOwner extends CompositionOwnerClaim {
  readonly state: 'preparing' | 'active' | 'draining' | 'releasing' | 'release_failed';
}

export interface CompositionPublicationStore {
  /** Immutable insert. An existing ID must have identical bytes. */
  save(profile: LockedProfile): Promise<void>;
  get(publicationId: string): Promise<LockedProfile | null>;
  /** First-save wall-clock timestamp (ISO); null when the id is unknown. */
  savedAt(publicationId: string): Promise<string | null>;
  head(scope: string): Promise<CompositionPublicationHead>;
  /** Claim before preparation. A previous claim must be explicitly released. */
  claim(
    scope: string,
    publicationId: string,
    ownerId: string,
    now: Date,
    ttlMs: number,
    role?: CompositionOwnerRole
  ): Promise<CompositionOwnerClaim>;
  /** Call only after exact bytes and every enabled Cordis Fiber are verified. */
  ready(claim: CompositionOwnerClaim, now: Date): Promise<boolean>;
  /** Close new Run admission while keeping the owner available to finish bound Runs. */
  drain(claim: CompositionOwnerClaim, now: Date): Promise<boolean>;
  renew(claim: CompositionOwnerClaim, now: Date, ttlMs: number): Promise<boolean>;
  /** Atomically fence this owner before disposal; refuse the last owner while Runs need it. */
  beginRelease(claim: CompositionOwnerClaim, now: Date): Promise<boolean>;
  /** Call only after actual resource disposal and a successful beginRelease. */
  released(claim: CompositionOwnerClaim, now: Date): Promise<boolean>;
  releaseFailed(claim: CompositionOwnerClaim): Promise<boolean>;
  isReady(claim: CompositionOwnerClaim, now: Date): Promise<boolean>;
  /** Expired or failed owners whose resource disposal has not been confirmed. */
  unconfirmed(scope: string, now: Date): Promise<readonly UnconfirmedCompositionOwner[]>;
  /** Compare-and-swap: success includes the newly committed generation. */
  publish(
    scope: string,
    expectedGeneration: number,
    publicationId: string,
    verifyArtifact: CompositionArtifactVerifier,
    /** Exact API admission owner, checked beside a live Worker in the pointer transaction. */
    requiredOwner: CompositionOwnerClaim
  ): Promise<CompositionPublicationHead | null>;
}

function cloneProfile(profile: LockedProfile): LockedProfile {
  return structuredClone(profile);
}

/** Recompute the sealed publicationId; shared by the SQLite adapter. */
export function assertPublicationIntegrity(profile: LockedProfile): void {
  if (lockProfile(profile, profile.artifacts).publicationId !== profile.publicationId)
    throw new Error('Composition publication failed integrity validation');
}

function validateScope(scope: string): void {
  if (!scope.trim() || scope.length > 160) throw new Error('Composition scope is invalid');
}

function validateOwner(ownerId: string): void {
  if (!ownerId.trim() || ownerId.length > 160) throw new Error('Composition owner ID is invalid');
}

function validateTtl(ttlMs: number): void {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > 300_000)
    throw new Error('Composition owner lease TTL is invalid');
}

type OwnerState = 'preparing' | 'active' | 'draining' | 'releasing' | 'released' | 'release_failed';

interface MemoryOwner {
  claim: CompositionOwnerClaim;
  state: OwnerState;
}

function ownerKey(scope: string, publicationId: string, ownerId: string): string {
  return JSON.stringify([scope, publicationId, ownerId]);
}

/** Same CAS semantics as PostgreSQL; useful for deterministic composition tests. */
export class InMemoryCompositionPublicationStore implements CompositionPublicationStore {
  private readonly profiles = new Map<string, LockedProfile>();
  private readonly firstSavedAt = new Map<string, string>();
  private readonly heads = new Map<string, CompositionPublicationHead>();
  private readonly owners = new Map<string, MemoryOwner>();

  async save(profile: LockedProfile): Promise<void> {
    assertPublicationIntegrity(profile);
    const existing = this.profiles.get(profile.publicationId);
    if (existing && JSON.stringify(existing) !== JSON.stringify(profile))
      throw new Error('Composition publication ID collision');
    // The timestamp of the FIRST save survives identical re-saves, matching
    // the PostgreSQL column whose ON CONFLICT update never touches created_at.
    if (!existing) this.firstSavedAt.set(profile.publicationId, new Date().toISOString());
    this.profiles.set(profile.publicationId, cloneProfile(profile));
  }

  async get(publicationId: string): Promise<LockedProfile | null> {
    const profile = this.profiles.get(publicationId);
    return profile ? cloneProfile(profile) : null;
  }

  async savedAt(publicationId: string): Promise<string | null> {
    return this.firstSavedAt.get(publicationId) ?? null;
  }

  async head(scope: string): Promise<CompositionPublicationHead> {
    validateScope(scope);
    return { ...(this.heads.get(scope) ?? { scope, generation: 0, publicationId: null }) };
  }

  async claim(
    scope: string,
    publicationId: string,
    ownerId: string,
    now: Date,
    ttlMs: number,
    role: CompositionOwnerRole = 'worker'
  ): Promise<CompositionOwnerClaim> {
    validateScope(scope);
    validateOwner(ownerId);
    validateTtl(ttlMs);
    if (!this.profiles.has(publicationId)) throw new Error('Unknown composition publication');
    const key = ownerKey(scope, publicationId, ownerId);
    const previous = this.owners.get(key);
    if (previous && previous.claim.role !== role)
      throw new Error('Composition owner role cannot change');
    if (previous && previous.state !== 'released')
      throw new Error('Composition owner still holds resources');
    const claim = {
      scope,
      publicationId,
      ownerId,
      role,
      fence: (previous?.claim.fence ?? 0) + 1,
      leaseExpiresAt: new Date(now.getTime() + ttlMs)
    };
    this.owners.set(key, { claim, state: 'preparing' });
    return { ...claim };
  }

  async ready(claim: CompositionOwnerClaim, now: Date): Promise<boolean> {
    const owner = this.owner(claim);
    if (!owner || owner.state !== 'preparing' || owner.claim.leaseExpiresAt <= now) return false;
    owner.state = 'active';
    return true;
  }

  async drain(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const owner = this.owner(claim);
    if (!owner || owner.state !== 'active') return false;
    owner.state = 'draining';
    return true;
  }

  async renew(claim: CompositionOwnerClaim, now: Date, ttlMs: number): Promise<boolean> {
    validateTtl(ttlMs);
    const owner = this.owner(claim);
    if (
      !owner ||
      !['preparing', 'active', 'draining'].includes(owner.state) ||
      owner.claim.leaseExpiresAt <= now
    )
      return false;
    owner.claim = { ...owner.claim, leaseExpiresAt: new Date(now.getTime() + ttlMs) };
    return true;
  }

  async beginRelease(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const owner = this.owner(claim);
    if (!owner || !['preparing', 'active', 'draining', 'release_failed'].includes(owner.state))
      return false;
    owner.state = 'releasing';
    return true;
  }

  async released(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const owner = this.owner(claim);
    if (!owner || owner.state !== 'releasing') return false;
    owner.state = 'released';
    return true;
  }

  async releaseFailed(claim: CompositionOwnerClaim): Promise<boolean> {
    const owner = this.owner(claim);
    if (!owner || !['preparing', 'active', 'draining', 'releasing'].includes(owner.state))
      return false;
    owner.state = 'release_failed';
    return true;
  }

  async isReady(claim: CompositionOwnerClaim, now: Date): Promise<boolean> {
    const owner = this.owner(claim);
    return owner?.state === 'active' && owner.claim.leaseExpiresAt > now;
  }

  async unconfirmed(scope: string, now: Date): Promise<readonly UnconfirmedCompositionOwner[]> {
    validateScope(scope);
    return [...this.owners.values()]
      .filter(
        (owner) =>
          owner.claim.scope === scope &&
          owner.state !== 'released' &&
          (owner.state === 'release_failed' || owner.claim.leaseExpiresAt <= now)
      )
      .map((owner) => ({
        ...owner.claim,
        leaseExpiresAt: new Date(owner.claim.leaseExpiresAt),
        state: owner.state as UnconfirmedCompositionOwner['state']
      }))
      .sort((a, b) => a.leaseExpiresAt.getTime() - b.leaseExpiresAt.getTime());
  }

  private owner(claim: CompositionOwnerClaim): MemoryOwner | undefined {
    const owner = this.owners.get(ownerKey(claim.scope, claim.publicationId, claim.ownerId));
    return owner?.claim.fence === claim.fence && owner.claim.role === claim.role
      ? owner
      : undefined;
  }

  async publish(
    scope: string,
    expectedGeneration: number,
    publicationId: string,
    verifyArtifact: CompositionArtifactVerifier,
    requiredOwner: CompositionOwnerClaim
  ): Promise<CompositionPublicationHead | null> {
    validateScope(scope);
    const profile = this.profiles.get(publicationId);
    if (!profile) throw new Error('Unknown composition publication');
    if (!profile.deployment)
      throw new Error('Published composition requires API and Worker deployment entries');
    for (const pin of profile.artifacts) await verifyArtifact(pin);
    if (
      requiredOwner.scope !== scope ||
      requiredOwner.publicationId !== publicationId ||
      requiredOwner.role !== 'api'
    )
      throw new Error('Published composition has no ready API admission owner');
    if (
      ![...this.owners.values()].some(
        (owner) =>
          owner.claim.scope === scope &&
          owner.claim.publicationId === publicationId &&
          owner.claim.role === 'worker' &&
          owner.state === 'active' &&
          owner.claim.leaseExpiresAt > new Date()
      )
    )
      throw new Error('Published composition has no ready execution owner');
    if (!(await this.isReady(requiredOwner, new Date())))
      throw new Error('Published composition has no ready API admission owner');
    const current = await this.head(scope);
    if (current.generation !== expectedGeneration) return null;
    const next = { scope, generation: expectedGeneration + 1, publicationId };
    this.heads.set(scope, next);
    return { ...next };
  }
}

interface HeadRow extends QueryResultRow {
  scope: string;
  generation: string | number;
  publication_id: string;
}

interface PublicationRow extends QueryResultRow {
  publication_id: string;
  profile: LockedProfile;
}

interface PinRow extends QueryResultRow {
  name: string;
  tenant_id: string;
  artifact_id: string;
  digest: string;
}

interface OwnerRow extends QueryResultRow {
  scope: string;
  publication_id: string;
  owner_id: string;
  role: CompositionOwnerRole;
  fence: string | number;
  lease_expires_at: Date;
}

interface UnconfirmedOwnerRow extends OwnerRow {
  state: UnconfirmedCompositionOwner['state'];
}

const claimOf = (row: OwnerRow): CompositionOwnerClaim => ({
  scope: row.scope,
  publicationId: row.publication_id,
  ownerId: row.owner_id,
  role: row.role,
  fence: Number(row.fence),
  leaseExpiresAt: row.lease_expires_at
});

/** Migration 0123. PostgreSQL owns the single published generation per scope. */
export class PgCompositionPublicationStore implements CompositionPublicationStore {
  constructor(private readonly pool: Pool) {}

  async claim(
    scope: string,
    publicationId: string,
    ownerId: string,
    _now: Date,
    ttlMs: number,
    role: CompositionOwnerRole = 'worker'
  ): Promise<CompositionOwnerClaim> {
    validateScope(scope);
    validateOwner(ownerId);
    validateTtl(ttlMs);
    const row = (
      await this.pool.query<OwnerRow>(
        `INSERT INTO plugin_composition_owners
           (scope, publication_id, owner_id, role, fence, state, lease_expires_at, acquired_at)
         VALUES ($1, $2, $3, $5, 1, 'preparing',
                 clock_timestamp() + ($4::integer * interval '1 millisecond'), clock_timestamp())
         ON CONFLICT (scope, publication_id, owner_id) DO UPDATE
           SET fence = plugin_composition_owners.fence + 1,
               state = 'preparing', lease_expires_at = EXCLUDED.lease_expires_at,
               acquired_at = EXCLUDED.acquired_at, released_at = NULL
         WHERE plugin_composition_owners.state = 'released'
           AND plugin_composition_owners.role = EXCLUDED.role
         RETURNING scope, publication_id, owner_id, role, fence, lease_expires_at`,
        [scope, publicationId, ownerId, ttlMs, role]
      )
    ).rows[0];
    if (!row) throw new Error('Composition owner still holds resources');
    return claimOf(row);
  }

  async ready(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE plugin_composition_owners SET state = 'active'
        WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
          AND role = $5
          AND state = 'preparing' AND lease_expires_at > clock_timestamp()`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.rowCount === 1;
  }

  async drain(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE plugin_composition_owners SET state = 'draining'
        WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
          AND role = $5
          AND state = 'active'`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.rowCount === 1;
  }

  async renew(claim: CompositionOwnerClaim, _now: Date, ttlMs: number): Promise<boolean> {
    validateTtl(ttlMs);
    const result = await this.pool.query(
      `UPDATE plugin_composition_owners
          SET lease_expires_at = clock_timestamp() + ($6::integer * interval '1 millisecond')
        WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
          AND role = $5
          AND state IN ('preparing', 'active', 'draining')
          AND lease_expires_at > clock_timestamp()`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role, ttlMs]
    );
    return result.rowCount === 1;
  }

  async beginRelease(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Run submission and publication use the same scope lock. Take it before
      // locking the owner row so release cannot race with admission or handoff.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [
        claim.scope
      ]);
      const owner = await client.query<{ state: OwnerState }>(
        `SELECT state FROM plugin_composition_owners
          WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
            AND role = $5
            AND state IN ('preparing', 'active', 'draining', 'release_failed')
          FOR UPDATE`,
        [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
      );
      if (owner.rowCount !== 1) {
        await client.query('COMMIT');
        return false;
      }
      // API owns admission, not execution of a bound Run. A preparing owner
      // also never served one; both may release after local requests quiesce.
      const activeRun =
        claim.role === 'api' || owner.rows[0]?.state === 'preparing'
          ? null
          : await client.query(
              `SELECT 1 FROM agent_runs
                WHERE composition_publication_id = $2
                  AND (composition_scope = $1 OR composition_scope IS NULL)
                  AND status IN ('pending', 'running', 'canceling')
                LIMIT 1`,
              [claim.scope, claim.publicationId]
            );
      if (activeRun?.rowCount) {
        const replacement = await client.query(
          `SELECT 1 FROM plugin_composition_owners
            WHERE scope = $1 AND publication_id = $2 AND state = 'active'
              AND role = $5
              AND lease_expires_at > clock_timestamp()
              AND (owner_id <> $3 OR fence <> $4)
            LIMIT 1 FOR SHARE`,
          [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
        );
        if (!replacement.rowCount) {
          await client.query('COMMIT');
          return false;
        }
      }
      await client.query(
        `UPDATE plugin_composition_owners
            SET state = 'releasing'
          WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
            AND role = $5`,
        [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async released(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE plugin_composition_owners
          SET state = 'released', released_at = clock_timestamp()
        WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
          AND role = $5
          AND state = 'releasing'`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.rowCount === 1;
  }

  async releaseFailed(claim: CompositionOwnerClaim): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE plugin_composition_owners SET state = 'release_failed'
        WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
          AND role = $5
          AND state IN ('preparing', 'active', 'draining', 'releasing')`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.rowCount === 1;
  }

  async isReady(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM plugin_composition_owners
        WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
          AND role = $5
          AND state = 'active' AND lease_expires_at > clock_timestamp()`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.rowCount === 1;
  }

  async unconfirmed(scope: string, _now: Date): Promise<readonly UnconfirmedCompositionOwner[]> {
    validateScope(scope);
    const rows = await this.pool.query<UnconfirmedOwnerRow>(
      `SELECT scope, publication_id, owner_id, role, fence, lease_expires_at, state
         FROM plugin_composition_owners
        WHERE scope = $1 AND state IN ('preparing', 'active', 'draining', 'releasing', 'release_failed')
          AND (state = 'release_failed' OR lease_expires_at <= clock_timestamp())
        ORDER BY lease_expires_at, owner_id`,
      [scope]
    );
    return rows.rows.map((row) => ({
      ...claimOf(row),
      state: row.state
    }));
  }

  async save(profile: LockedProfile): Promise<void> {
    assertPublicationIntegrity(profile);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const pin of profile.artifacts) {
        const artifact = await client.query(
          `SELECT id FROM artifacts
           WHERE id = $1 AND tenant_id = $2 AND digest = $3
             AND status = 'available' AND blob_key IS NOT NULL
           FOR UPDATE`,
          [pin.artifactId, pin.tenantId, pin.digest]
        );
        if (artifact.rowCount !== 1)
          throw new Error(`Executable artifact ${pin.name} is unavailable or has changed`);
      }
      const result = await client.query<PublicationRow>(
        `INSERT INTO plugin_composition_publications (publication_id, profile)
         VALUES ($1, $2::jsonb)
         ON CONFLICT (publication_id) DO UPDATE SET publication_id = EXCLUDED.publication_id
         WHERE plugin_composition_publications.profile = EXCLUDED.profile
         RETURNING publication_id, profile`,
        [profile.publicationId, JSON.stringify(profile)]
      );
      if (result.rowCount !== 1) throw new Error('Composition publication ID collision');
      for (const pin of profile.artifacts) {
        await client.query(
          `INSERT INTO plugin_composition_artifact_pins
           (publication_id, name, tenant_id, artifact_id, digest)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (publication_id, name) DO NOTHING`,
          [profile.publicationId, pin.name, pin.tenantId, pin.artifactId, pin.digest]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async get(publicationId: string): Promise<LockedProfile | null> {
    const row = (
      await this.pool.query<PublicationRow>(
        'SELECT publication_id, profile FROM plugin_composition_publications WHERE publication_id = $1',
        [publicationId]
      )
    ).rows[0];
    if (!row) return null;
    if (row.profile.publicationId !== row.publication_id)
      throw new Error('Stored composition publication ID drift');
    assertPublicationIntegrity(row.profile);
    const pins = await this.pool.query<PinRow>(
      `SELECT name, tenant_id, artifact_id, digest FROM plugin_composition_artifact_pins
       WHERE publication_id = $1 ORDER BY name`,
      [publicationId]
    );
    const expectedPins = new Map(row.profile.artifacts.map((pin) => [pin.name, pin]));
    if (
      pins.rows.length !== row.profile.artifacts.length ||
      pins.rows.some((pin) => {
        const expected = expectedPins.get(pin.name);
        return (
          !expected ||
          pin.name !== expected.name ||
          pin.tenant_id !== expected.tenantId ||
          pin.artifact_id !== expected.artifactId ||
          pin.digest !== expected.digest
        );
      })
    )
      throw new Error('Stored composition artifact pins drifted from the publication');
    return row.profile;
  }

  async savedAt(publicationId: string): Promise<string | null> {
    // created_at is set by the column DEFAULT on insert and never updated by
    // save()'s ON CONFLICT branch, so this reads the original first-save time.
    const row = (
      await this.pool.query<{ created_at: Date }>(
        'SELECT created_at FROM plugin_composition_publications WHERE publication_id = $1',
        [publicationId]
      )
    ).rows[0];
    return row ? new Date(row.created_at).toISOString() : null;
  }

  async head(scope: string): Promise<CompositionPublicationHead> {
    validateScope(scope);
    const row = (
      await this.pool.query<HeadRow>(
        'SELECT scope, generation, publication_id FROM plugin_composition_heads WHERE scope = $1',
        [scope]
      )
    ).rows[0];
    return row
      ? { scope: row.scope, generation: Number(row.generation), publicationId: row.publication_id }
      : { scope, generation: 0, publicationId: null };
  }

  async publish(
    scope: string,
    expectedGeneration: number,
    publicationId: string,
    verifyArtifact: CompositionArtifactVerifier,
    requiredOwner: CompositionOwnerClaim
  ): Promise<CompositionPublicationHead | null> {
    validateScope(scope);
    if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0)
      throw new Error('Expected composition generation is invalid');
    const profile = await this.get(publicationId);
    if (!profile) throw new Error('Unknown composition publication');
    if (!profile.deployment)
      throw new Error('Published composition requires API and Worker deployment entries');
    if (
      requiredOwner.scope !== scope ||
      requiredOwner.publicationId !== publicationId ||
      requiredOwner.role !== 'api'
    )
      throw new Error('Published composition has no ready API admission owner');
    for (const pin of profile.artifacts) await verifyArtifact(pin);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Run admission takes this lock inside its insert transaction. It also
      // fences the previously absent head row on first publication.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [scope]);
      const workerReady = await client.query(
        `SELECT 1 FROM plugin_composition_owners
          WHERE scope = $1 AND publication_id = $2 AND role = 'worker'
            AND state = 'active' AND lease_expires_at > clock_timestamp()
          LIMIT 1 FOR SHARE`,
        [scope, publicationId]
      );
      if (workerReady.rowCount !== 1)
        throw new Error('Published composition has no ready execution owner');
      const apiReady = await client.query(
        `SELECT 1 FROM plugin_composition_owners
            WHERE scope = $1 AND publication_id = $2 AND owner_id = $3 AND fence = $4
              AND role = 'api' AND state = 'active'
              AND lease_expires_at > clock_timestamp()
            LIMIT 1 FOR SHARE`,
        [scope, publicationId, requiredOwner.ownerId, requiredOwner.fence]
      );
      if (apiReady.rowCount !== 1)
        throw new Error('Published composition has no ready API admission owner');
      const row = (
        await client.query<HeadRow>(
          `INSERT INTO plugin_composition_heads (scope, generation, publication_id)
         SELECT $1, 1, publication_id FROM plugin_composition_publications
          WHERE publication_id = $3
            AND ($2 = 0 OR EXISTS (SELECT 1 FROM plugin_composition_heads WHERE scope = $1))
         ON CONFLICT (scope) DO UPDATE
           SET generation = plugin_composition_heads.generation + 1,
               publication_id = EXCLUDED.publication_id,
               updated_at = now()
         WHERE plugin_composition_heads.generation = $2
         RETURNING scope, generation, publication_id`,
          [scope, expectedGeneration, publicationId]
        )
      ).rows[0];
      await client.query('COMMIT');
      return row
        ? {
            scope: row.scope,
            generation: Number(row.generation),
            publicationId: row.publication_id
          }
        : null;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
