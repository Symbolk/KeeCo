import { createHash } from 'node:crypto';
import type { Pool, QueryResultRow } from 'pg';
import { lockProfile, type CompositionArtifactPin, type LockedProfile } from './bundle.js';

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

export interface CompositionPublicationStore {
  /** Immutable insert. An existing ID must have identical bytes. */
  save(profile: LockedProfile): Promise<void>;
  get(publicationId: string): Promise<LockedProfile | null>;
  head(scope: string): Promise<CompositionPublicationHead>;
  /** Compare-and-swap: success includes the newly committed generation. */
  publish(
    scope: string,
    expectedGeneration: number,
    publicationId: string,
    verifyArtifact: CompositionArtifactVerifier
  ): Promise<CompositionPublicationHead | null>;
}

function cloneProfile(profile: LockedProfile): LockedProfile {
  return structuredClone(profile);
}

function assertPublicationIntegrity(profile: LockedProfile): void {
  if (lockProfile(profile, profile.artifacts).publicationId !== profile.publicationId)
    throw new Error('Composition publication failed integrity validation');
}

function validateScope(scope: string): void {
  if (!scope.trim() || scope.length > 160) throw new Error('Composition scope is invalid');
}

/** Same CAS semantics as PostgreSQL; useful for deterministic composition tests. */
export class InMemoryCompositionPublicationStore implements CompositionPublicationStore {
  private readonly profiles = new Map<string, LockedProfile>();
  private readonly heads = new Map<string, CompositionPublicationHead>();

  async save(profile: LockedProfile): Promise<void> {
    assertPublicationIntegrity(profile);
    const existing = this.profiles.get(profile.publicationId);
    if (existing && JSON.stringify(existing) !== JSON.stringify(profile))
      throw new Error('Composition publication ID collision');
    this.profiles.set(profile.publicationId, cloneProfile(profile));
  }

  async get(publicationId: string): Promise<LockedProfile | null> {
    const profile = this.profiles.get(publicationId);
    return profile ? cloneProfile(profile) : null;
  }

  async head(scope: string): Promise<CompositionPublicationHead> {
    validateScope(scope);
    return { ...(this.heads.get(scope) ?? { scope, generation: 0, publicationId: null }) };
  }

  async publish(
    scope: string,
    expectedGeneration: number,
    publicationId: string,
    verifyArtifact: CompositionArtifactVerifier
  ): Promise<CompositionPublicationHead | null> {
    validateScope(scope);
    const profile = this.profiles.get(publicationId);
    if (!profile) throw new Error('Unknown composition publication');
    for (const pin of profile.artifacts) await verifyArtifact(pin);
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

/** Migration 0123. PostgreSQL owns the single published generation per scope. */
export class PgCompositionPublicationStore implements CompositionPublicationStore {
  constructor(private readonly pool: Pool) {}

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
    verifyArtifact: CompositionArtifactVerifier
  ): Promise<CompositionPublicationHead | null> {
    validateScope(scope);
    if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0)
      throw new Error('Expected composition generation is invalid');
    const profile = await this.get(publicationId);
    if (!profile) throw new Error('Unknown composition publication');
    for (const pin of profile.artifacts) await verifyArtifact(pin);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Run admission takes this lock inside its insert transaction. It also
      // fences the previously absent head row on first publication.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [scope]);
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
