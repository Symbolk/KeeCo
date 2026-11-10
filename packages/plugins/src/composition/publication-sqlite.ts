import type { LockedProfile } from './bundle.js';
import type { SqliteDatabase, SqliteValue } from '@keeco/storage/local';
import {
  assertPublicationIntegrity,
  type CompositionArtifactVerifier,
  type CompositionOwnerClaim,
  type CompositionOwnerRole,
  type CompositionPublicationHead,
  type CompositionPublicationStore,
  type UnconfirmedCompositionOwner
} from './publication.js';

/**
 * SQLite adapter for the durable composition admission pointer (edge-cloud
 * stage A, T10). Same `CompositionPublicationStore` contract as the
 * PostgreSQL store (migration 0123): owner claim/fence leases, head
 * compare-and-swap, immutable publications with identical-bytes re-saves.
 *
 * Differences imposed by the single SQLite owner (interfaces.md §0):
 * - No cross-statement transaction script: every state transition is a
 *   conditional batch (`transaction(statements)`) whose guarded UPDATE is the
 *   CAS; read-then-branch flows re-verify the guarded condition inside the
 *   batch so a stale read can never commit.
 * - No database clock: lease checks compare the caller-supplied `now`
 *   (ISO-8601 UTC strings compare lexicographically).
 * - No advisory lock: scope serialization is `coordinate(compositionScopeKey(
 *   scope), …)`. Run admission against a published composition must hold the
 *   same key (see `compositionScopeKey`), mirroring the PostgreSQL rule that
 *   run submission and publication lock the same scope.
 *
 * The optional `artifacts` metadata check in `save` reads the artifacts table
 * owned by `packages/artifacts` in the same database, exactly as the
 * PostgreSQL store reads the artifacts table in its own transaction; the
 * byte-level verification at publish time remains the real gate.
 */

/** In-process scope lock shared with SQLite run admission (A04 RunStore). */
export const compositionScopeKey = (scope: string): string => `composition-scope:${scope}`;

export interface SqliteCompositionPublicationOptions {
  /**
   * Conservative unless provided: resolves whether Runs are still bound to
   * `publicationId` in `scope` (pending/running/canceling). Without run
   * knowledge a worker owner is only released when a live replacement owner
   * exists — the safe direction of the PostgreSQL rule.
   */
  hasActiveBoundRuns?(publicationId: string, scope: string): Promise<boolean>;
}

type Row = Record<string, SqliteValue>;

const OWNER_STATES_UNCONFIRMED = "('preparing','active','draining','releasing','release_failed')";

const claimOf = (row: Row): CompositionOwnerClaim => ({
  scope: String(row['scope']),
  publicationId: String(row['publication_id']),
  ownerId: String(row['owner_id']),
  role: String(row['role']) as CompositionOwnerRole,
  fence: Number(row['fence']),
  leaseExpiresAt: new Date(String(row['lease_expires_at']))
});

const iso = (date: Date): string => date.toISOString();

/** Same domain protocol as PostgreSQL; borrows the local host's sole DB owner. */
export class SqliteCompositionPublicationStore implements CompositionPublicationStore {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly options: SqliteCompositionPublicationOptions = {}
  ) {}

  async initialize(): Promise<void> {
    await this.database.migrate('composition', 1, [
      {
        sql: `CREATE TABLE IF NOT EXISTS plugin_composition_publications (
        publication_id TEXT PRIMARY KEY,
        profile TEXT NOT NULL CHECK(json_valid(profile)),
        created_at TEXT NOT NULL)`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS plugin_composition_artifact_pins (
        publication_id TEXT NOT NULL,
        name TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        artifact_id TEXT NOT NULL,
        digest TEXT NOT NULL,
        PRIMARY KEY (publication_id, name))`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS plugin_composition_heads (
        scope TEXT PRIMARY KEY,
        generation INTEGER NOT NULL,
        publication_id TEXT NOT NULL,
        updated_at TEXT NOT NULL)`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS plugin_composition_owners (
        scope TEXT NOT NULL,
        publication_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        role TEXT NOT NULL,
        fence INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('preparing','active','draining','releasing','released','release_failed')),
        lease_expires_at TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        released_at TEXT,
        PRIMARY KEY (scope, publication_id, owner_id))`
      },
      {
        sql: `CREATE INDEX IF NOT EXISTS plugin_composition_owners_unconfirmed
        ON plugin_composition_owners(scope, state, lease_expires_at, owner_id)`
      },
      {
        sql: `CREATE INDEX IF NOT EXISTS plugin_composition_owners_replacement
        ON plugin_composition_owners(scope, publication_id, role, state, lease_expires_at)`
      }
    ]);
  }

  async save(profile: LockedProfile): Promise<void> {
    assertPublicationIntegrity(profile);
    for (const pin of profile.artifacts) {
      const artifact = await this.database.query(
        `SELECT 1 FROM artifacts
          WHERE id = ? AND tenant_id = ? AND digest = ? AND status = 'available'
            AND blob_key IS NOT NULL`,
        [pin.artifactId, pin.tenantId, pin.digest]
      );
      if (artifact.rows.length !== 1)
        throw new Error(`Executable artifact ${pin.name} is unavailable or has changed`);
    }
    const results = await this.database.transaction([
      {
        sql: `INSERT INTO plugin_composition_publications (publication_id, profile, created_at)
        VALUES (?, ?, ?)
        ON CONFLICT(publication_id) DO UPDATE SET publication_id = excluded.publication_id
          WHERE plugin_composition_publications.profile = excluded.profile`,
        params: [profile.publicationId, JSON.stringify(profile), iso(new Date())]
      },
      ...profile.artifacts.map((pin) => ({
        sql: `INSERT INTO plugin_composition_artifact_pins
          (publication_id, name, tenant_id, artifact_id, digest)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(publication_id, name) DO NOTHING`,
        params: [profile.publicationId, pin.name, pin.tenantId, pin.artifactId, pin.digest]
      }))
    ]);
    if (results[0]!.changes !== 1) throw new Error('Composition publication ID collision');
  }

  async get(publicationId: string): Promise<LockedProfile | null> {
    const row = (
      await this.database.query(
        'SELECT publication_id, profile FROM plugin_composition_publications WHERE publication_id = ?',
        [publicationId]
      )
    ).rows[0];
    if (!row) return null;
    const profile = JSON.parse(String(row['profile'])) as LockedProfile;
    if (profile.publicationId !== String(row['publication_id']))
      throw new Error('Stored composition publication ID drift');
    assertPublicationIntegrity(profile);
    const pins = (
      await this.database.query(
        `SELECT name, tenant_id, artifact_id, digest FROM plugin_composition_artifact_pins
          WHERE publication_id = ? ORDER BY name`,
        [publicationId]
      )
    ).rows;
    const expectedPins = new Map(profile.artifacts.map((pin) => [pin.name, pin]));
    if (
      pins.length !== profile.artifacts.length ||
      pins.some((pin) => {
        const expected = expectedPins.get(String(pin['name']));
        return (
          !expected ||
          String(pin['name']) !== expected.name ||
          String(pin['tenant_id']) !== expected.tenantId ||
          String(pin['artifact_id']) !== expected.artifactId ||
          String(pin['digest']) !== expected.digest
        );
      })
    )
      throw new Error('Stored composition artifact pins drifted from the publication');
    return profile;
  }

  async savedAt(publicationId: string): Promise<string | null> {
    const row = (
      await this.database.query(
        'SELECT created_at FROM plugin_composition_publications WHERE publication_id = ?',
        [publicationId]
      )
    ).rows[0];
    // The ON CONFLICT branch of save() never touches created_at, so this is
    // the original first-save timestamp, as in PostgreSQL.
    return row ? String(row['created_at']) : null;
  }

  async head(scope: string): Promise<CompositionPublicationHead> {
    validateScope(scope);
    const row = (
      await this.database.query(
        'SELECT scope, generation, publication_id FROM plugin_composition_heads WHERE scope = ?',
        [scope]
      )
    ).rows[0];
    return row
      ? {
          scope: String(row['scope']),
          generation: Number(row['generation']),
          publicationId: String(row['publication_id'])
        }
      : { scope, generation: 0, publicationId: null };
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
    const lease = iso(new Date(now.getTime() + ttlMs));
    const result = await this.database.query(
      `INSERT INTO plugin_composition_owners
         (scope, publication_id, owner_id, role, fence, state, lease_expires_at, acquired_at)
       SELECT ?, ?, ?, ?, 1, 'preparing', ?, ?
        WHERE EXISTS (SELECT 1 FROM plugin_composition_publications WHERE publication_id = ?)
       ON CONFLICT(scope, publication_id, owner_id) DO UPDATE
         SET fence = plugin_composition_owners.fence + 1,
             state = 'preparing',
             lease_expires_at = excluded.lease_expires_at,
             acquired_at = excluded.acquired_at,
             released_at = NULL
       WHERE plugin_composition_owners.state = 'released'
         AND plugin_composition_owners.role = excluded.role
       RETURNING scope, publication_id, owner_id, role, fence, lease_expires_at`,
      [scope, publicationId, ownerId, role, lease, iso(now), publicationId]
    );
    const row = result.rows[0];
    if (row) return claimOf(row);
    const existing = (
      await this.database.query(
        `SELECT state, role FROM plugin_composition_owners
          WHERE scope = ? AND publication_id = ? AND owner_id = ?`,
        [scope, publicationId, ownerId]
      )
    ).rows[0];
    if (!existing) throw new Error('Unknown composition publication');
    if (String(existing['role']) !== role) throw new Error('Composition owner role cannot change');
    throw new Error('Composition owner still holds resources');
  }

  async ready(claim: CompositionOwnerClaim, now: Date): Promise<boolean> {
    const result = await this.database.query(
      `UPDATE plugin_composition_owners SET state = 'active'
        WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
          AND state = 'preparing' AND lease_expires_at > ?`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role, iso(now)]
    );
    return result.changes === 1;
  }

  async drain(claim: CompositionOwnerClaim, _now: Date): Promise<boolean> {
    const result = await this.database.query(
      `UPDATE plugin_composition_owners SET state = 'draining'
        WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
          AND state = 'active'`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.changes === 1;
  }

  async renew(claim: CompositionOwnerClaim, now: Date, ttlMs: number): Promise<boolean> {
    validateTtl(ttlMs);
    const result = await this.database.query(
      `UPDATE plugin_composition_owners SET lease_expires_at = ?
        WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
          AND state IN ('preparing', 'active', 'draining') AND lease_expires_at > ?`,
      [
        iso(new Date(now.getTime() + ttlMs)),
        claim.scope,
        claim.publicationId,
        claim.ownerId,
        claim.fence,
        claim.role,
        iso(now)
      ]
    );
    return result.changes === 1;
  }

  async beginRelease(claim: CompositionOwnerClaim, now: Date): Promise<boolean> {
    return this.database.coordinate(compositionScopeKey(claim.scope), async () => {
      const owner = (
        await this.database.query(
          `SELECT scope, publication_id, owner_id, role, fence, lease_expires_at, state
             FROM plugin_composition_owners
            WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
              AND state IN ('preparing', 'active', 'draining', 'release_failed')`,
          [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
        )
      ).rows[0];
      if (!owner) return false;
      // API owns admission, not execution of a bound Run. A preparing owner
      // also never served one; both may release after local requests quiesce.
      if (claim.role === 'worker' && owner['state'] !== 'preparing') {
        const activeRuns = this.options.hasActiveBoundRuns
          ? await this.options.hasActiveBoundRuns(claim.publicationId, claim.scope)
          : true;
        if (activeRuns) {
          const replacement = (
            await this.database.query(
              `SELECT 1 FROM plugin_composition_owners
                WHERE scope = ? AND publication_id = ? AND role = ? AND state = 'active'
                  AND lease_expires_at > ? AND (owner_id <> ? OR fence <> ?)
                LIMIT 1`,
              [claim.scope, claim.publicationId, claim.role, iso(now), claim.ownerId, claim.fence]
            )
          ).rows[0];
          if (!replacement) return false;
        }
      }
      // The CAS re-verifies the state read above, so a writer that is not
      // honoring compositionScopeKey cannot turn this into a lost transition.
      const result = await this.database.query(
        `UPDATE plugin_composition_owners SET state = 'releasing'
          WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
            AND state = ?`,
        [
          claim.scope,
          claim.publicationId,
          claim.ownerId,
          claim.fence,
          claim.role,
          String(owner['state'])
        ]
      );
      return result.changes === 1;
    });
  }

  async released(claim: CompositionOwnerClaim, now: Date): Promise<boolean> {
    const result = await this.database.query(
      `UPDATE plugin_composition_owners SET state = 'released', released_at = ?
        WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
          AND state = 'releasing'`,
      [iso(now), claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.changes === 1;
  }

  async releaseFailed(claim: CompositionOwnerClaim): Promise<boolean> {
    const result = await this.database.query(
      `UPDATE plugin_composition_owners SET state = 'release_failed'
        WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
          AND state IN ('preparing', 'active', 'draining', 'releasing')`,
      [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role]
    );
    return result.changes === 1;
  }

  async isReady(claim: CompositionOwnerClaim, now: Date): Promise<boolean> {
    const row = (
      await this.database.query(
        `SELECT 1 FROM plugin_composition_owners
          WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = ?
            AND state = 'active' AND lease_expires_at > ?`,
        [claim.scope, claim.publicationId, claim.ownerId, claim.fence, claim.role, iso(now)]
      )
    ).rows[0];
    return Boolean(row);
  }

  async unconfirmed(scope: string, now: Date): Promise<readonly UnconfirmedCompositionOwner[]> {
    validateScope(scope);
    const rows = (
      await this.database.query(
        `SELECT scope, publication_id, owner_id, role, fence, lease_expires_at, state
           FROM plugin_composition_owners
          WHERE scope = ? AND state IN ${OWNER_STATES_UNCONFIRMED}
            AND (state = 'release_failed' OR lease_expires_at <= ?)
          ORDER BY lease_expires_at, owner_id`,
        [scope, iso(now)]
      )
    ).rows;
    return rows.map((row) => ({
      ...claimOf(row),
      state: String(row['state']) as UnconfirmedCompositionOwner['state']
    }));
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
    return this.database.coordinate(compositionScopeKey(scope), async () => {
      const checks = await this.database.transaction([
        {
          sql: `SELECT 1 FROM plugin_composition_owners
            WHERE scope = ? AND publication_id = ? AND role = 'worker'
              AND state = 'active' AND lease_expires_at > ?
            LIMIT 1`,
          params: [scope, publicationId, iso(new Date())]
        },
        {
          sql: `SELECT 1 FROM plugin_composition_owners
            WHERE scope = ? AND publication_id = ? AND owner_id = ? AND fence = ? AND role = 'api'
              AND state = 'active' AND lease_expires_at > ?
            LIMIT 1`,
          params: [
            scope,
            publicationId,
            requiredOwner.ownerId,
            requiredOwner.fence,
            iso(new Date())
          ]
        }
      ]);
      if (checks[0]!.rows.length !== 1)
        throw new Error('Published composition has no ready execution owner');
      if (checks[1]!.rows.length !== 1)
        throw new Error('Published composition has no ready API admission owner');
      const stamp = iso(new Date());
      const results = await this.database.transaction([
        {
          // Head CAS for an existing pointer row: generation must match.
          sql: `UPDATE plugin_composition_heads
             SET generation = generation + 1, publication_id = ?, updated_at = ?
            WHERE scope = ? AND generation = ?`,
          params: [publicationId, stamp, scope, expectedGeneration]
        },
        {
          // First publication for the scope: only when the caller saw
          // generation 0 and no pointer row exists.
          sql: `INSERT INTO plugin_composition_heads (scope, generation, publication_id, updated_at)
            SELECT ?, 1, ?, ?
             WHERE ? = 0 AND NOT EXISTS (SELECT 1 FROM plugin_composition_heads WHERE scope = ?)`,
          params: [scope, publicationId, stamp, expectedGeneration, scope]
        },
        {
          sql: 'SELECT scope, generation, publication_id FROM plugin_composition_heads WHERE scope = ?',
          params: [scope]
        }
      ]);
      if (results[0]!.changes !== 1 && results[1]!.changes !== 1) return null;
      const head = results[2]!.rows[0];
      return head
        ? {
            scope: String(head['scope']),
            generation: Number(head['generation']),
            publicationId: String(head['publication_id'])
          }
        : null;
    });
  }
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
