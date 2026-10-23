import { documentAssetLocalization } from '@keeco/contracts';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { ArtifactService } from '@keeco/artifacts';
import { parseAgentSkill } from '@keeco/imports';
import {
  StandardResourceDrainPending,
  type StandardResourceContext,
  type StandardResourceOwner
} from '@keeco/plugin-platform';
import {
  MAX_SKILL_ENTRY_BYTES,
  SKILL_ENTRY_PATH,
  SkillError,
  SkillPublicationService,
  PgSkillPublicationStore,
  canonicalSkillManifest,
  type SkillManifest,
  type SkillAssetEntry,
  type SkillService
} from '@keeco/plugins/builtin/skills';

type OwnerState = 'preparing' | 'active' | 'releasing' | 'released';

interface OwnerRow extends QueryResultRow {
  fingerprint: string;
  skill_key: string;
  skill_id: string | null;
  revision_id: string | null;
  manifest_digest: string | null;
  publication_digest: string | null;
  state: OwnerState;
}

const digest = (value: Uint8Array | string): string =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  return value;
}

/** Releasing with another operator must identify the same acquisition. */
function fingerprint(context: StandardResourceContext): string {
  return digest(
    JSON.stringify(
      canonical({
        tenantId: context.actor.tenantId,
        installationId: context.installationId,
        packageId: context.packageId,
        revisionDigest: context.revisionDigest,
        controlVersion: context.controlVersion,
        acquisitionKey: context.acquisitionKey,
        component: context.component,
        assets: context.assets
      })
    )
  );
}

function skillKey(context: StandardResourceContext): string {
  return `standard.${digest(`${context.actor.tenantId}:${context.acquisitionKey}`).slice(7)}`;
}

function assetKind(path: string): Pick<SkillAssetEntry, 'kind' | 'mediaType'> {
  if (path.endsWith('.md')) return { kind: 'reference', mediaType: 'text/markdown' };
  if (path.endsWith('.json')) return { kind: 'reference', mediaType: 'application/json' };
  if (path.endsWith('.py')) return { kind: 'code', mediaType: 'text/x-python' };
  if (path.endsWith('.sh')) return { kind: 'code', mediaType: 'text/x-shellscript' };
  if (path.endsWith('.js')) return { kind: 'code', mediaType: 'text/javascript' };
  if (path.endsWith('.go')) return { kind: 'code', mediaType: 'text/x-go' };
  if (path.endsWith('.sql')) return { kind: 'code', mediaType: 'text/x-sql' };
  if (path.endsWith('.txt') || path.endsWith('.yaml') || path.endsWith('.yml'))
    return { kind: 'reference', mediaType: 'text/plain' };
  throw new Error(`Standard skill asset ${path} has no supported skill media type`);
}

/**
 * A standard package's SKILL.md is instruction data, never executable code in
 * the API. The acquisition key is durable so a process crash cannot turn a
 * half-published skill into an untracked installation. The advisory lock spans
 * artifact verification, skill publication and the owner receipt; release
 * waits for that entire transition and leaves a tombstone for late replays.
 */
export class StandardSkillOwner implements StandardResourceOwner {
  private readonly publications: SkillPublicationService;

  constructor(
    private readonly pool: Pool,
    private readonly artifacts: ArtifactService,
    private readonly skills: SkillService
  ) {
    this.publications = new SkillPublicationService(skills, new PgSkillPublicationStore(pool));
  }

  async publicationOf(tenantId: string, acquisitionKey: string): Promise<string | null> {
    const row = (
      await this.pool.query<{ publication_digest: string | null }>(
        `SELECT publication_digest FROM standard_skill_owners
           WHERE tenant_id = $1 AND acquisition_key = $2 AND state = 'active'`,
        [tenantId, acquisitionKey]
      )
    ).rows[0];
    return row?.publication_digest ?? null;
  }

  private async withKey<T>(
    context: StandardResourceContext,
    operation: (client: PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    const lock = `standard-skill:${context.actor.tenantId}:${context.acquisitionKey}`;
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1::text, 0))', [lock]);
      try {
        return await operation(client);
      } finally {
        await client.query('SELECT pg_advisory_unlock(hashtextextended($1::text, 0))', [lock]);
      }
    } finally {
      client.release();
    }
  }

  private async ownerRow(
    client: PoolClient,
    context: StandardResourceContext,
    initial: 'preparing' | 'released'
  ): Promise<OwnerRow> {
    const tenantId = context.actor.tenantId;
    const identity = fingerprint(context);
    const key = skillKey(context);
    await client.query(
      `INSERT INTO standard_skill_owners
         (tenant_id, acquisition_key, installation_id, fingerprint, skill_key, state, released_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'released' THEN now() ELSE NULL END)
       ON CONFLICT (tenant_id, acquisition_key) DO NOTHING`,
      [tenantId, context.acquisitionKey, context.installationId, identity, key, initial]
    );
    const row = (
      await client.query<OwnerRow>(
        `SELECT fingerprint, skill_key, skill_id, revision_id, manifest_digest,
                publication_digest, state
           FROM standard_skill_owners WHERE tenant_id = $1 AND acquisition_key = $2`,
        [tenantId, context.acquisitionKey]
      )
    ).rows[0];
    if (!row || row.fingerprint !== identity || row.skill_key !== key)
      throw new Error('Standard skill acquisition identity changed');
    return row;
  }

  private async verifiedInstruction(context: StandardResourceContext): Promise<Uint8Array> {
    const name = context.component.name;
    const path = context.component.descriptor['path'];
    if (
      context.component.kind !== 'agent-skill' ||
      typeof path !== 'string' ||
      path !== `skills/${name}/SKILL.md`
    )
      throw new Error('Standard skill entry declaration is invalid');
    const matches = context.assets.filter((asset) => asset.path === path);
    if (matches.length !== 1) throw new Error('Standard skill entry artifact is missing');
    const asset = matches[0]!;
    if (asset.sizeBytes > MAX_SKILL_ENTRY_BYTES)
      throw new Error('Standard skill entry exceeds its instruction limit');
    const { record, reader } = await this.artifacts.openReader(
      context.actor.tenantId,
      asset.artifactId
    );
    try {
      if (
        record.id !== asset.artifactId ||
        record.digest !== asset.digest ||
        record.sizeBytes !== asset.sizeBytes
      )
        throw new Error('Standard skill entry artifact changed');
      const chunks: Uint8Array[] = [];
      let size = 0;
      const hash = createHash('sha256');
      for (;;) {
        const chunk = await reader.next();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > MAX_SKILL_ENTRY_BYTES)
          throw new Error('Standard skill entry bytes exceed limit');
        hash.update(chunk.value);
        chunks.push(chunk.value);
      }
      if (size !== asset.sizeBytes || `sha256:${hash.digest('hex')}` !== asset.digest)
        throw new Error('Standard skill entry bytes changed');
      return Uint8Array.from(Buffer.concat(chunks));
    } finally {
      await reader.close();
    }
  }

  async acquire(context: StandardResourceContext): Promise<{
    resourceId: string;
    acquisitionKey: string;
  }> {
    return this.withKey(context, async (client) => {
      const row = await this.ownerRow(client, context, 'preparing');
      if (row.state === 'released' || row.state === 'releasing')
        throw new Error('Standard skill acquisition has been released');
      if (row.state === 'active') {
        if (!row.skill_id || !row.revision_id)
          throw new Error('Standard skill owner receipt is incomplete');
        const revision = await this.skills.getRevision(context.actor.tenantId, row.revision_id);
        if (revision.skillId !== row.skill_id || revision.revoked || revision.status !== 'ready')
          throw new Error('Standard skill owner revision is no longer ready');
        if (!row.publication_digest)
          throw new Error('Standard skill owner publication is incomplete');
        await this.publications.resolve(context.actor.tenantId, row.publication_digest);
        return { resourceId: row.revision_id, acquisitionKey: context.acquisitionKey };
      }

      const bytes = await this.verifiedInstruction(context);
      const parsed = parseAgentSkill(bytes, context.component.name);
      const prefix = `skills/${parsed.name}/`;
      const assets: SkillAssetEntry[] = context.assets
        .filter((asset) => asset.path.startsWith(prefix))
        .map((asset) => {
          const path = asset.path.slice(prefix.length);
          return {
            path,
            ...(path === SKILL_ENTRY_PATH
              ? { kind: 'instruction' as const, mediaType: 'text/markdown' }
              : assetKind(path)),
            contentDigest: asset.digest,
            sizeBytes: asset.sizeBytes
          };
        });
      let skill;
      try {
        skill = await this.skills.getSkill(context.actor.tenantId, { key: row.skill_key });
      } catch (error) {
        if (!(error instanceof SkillError) || error.code !== 'skill_not_found') throw error;
        try {
          skill = await this.skills.createSkill({
            tenantId: context.actor.tenantId,
            key: row.skill_key,
            ...documentAssetLocalization(parsed.metadata),
            name: parsed.name,
            description: String(parsed.metadata['description']),
            actor: context.actor.subjectId
          });
        } catch (createError) {
          if (!(createError instanceof SkillError) || createError.code !== 'skill_key_conflict')
            throw createError;
          skill = await this.skills.getSkill(context.actor.tenantId, { key: row.skill_key });
        }
      }
      const manifest: SkillManifest = {
        ...documentAssetLocalization(parsed.metadata),
        entry: SKILL_ENTRY_PATH,
        assets,
        inputSchemaDigest: digest('{}'),
        outputSchemaDigest: digest('{}'),
        operations: ['execute']
      };
      const manifestDigest = canonicalSkillManifest(manifest).digest;
      await client.query(
        `UPDATE standard_skill_owners SET manifest_digest = $3, updated_at = now()
           WHERE tenant_id = $1 AND acquisition_key = $2 AND state = 'preparing'`,
        [context.actor.tenantId, context.acquisitionKey, manifestDigest]
      );
      const published = await this.skills.publishRevision({
        tenantId: context.actor.tenantId,
        skillId: skill.id,
        actor: context.actor.subjectId,
        sourceDigest: parsed.digest,
        manifest
      });
      const publication = await this.publications.capture(
        context.actor.tenantId,
        published.revision.id
      );
      await client.query(
        `UPDATE standard_skill_owners SET state = 'active', skill_id = $3,
               revision_id = $4, publication_digest = $5, updated_at = now()
           WHERE tenant_id = $1 AND acquisition_key = $2 AND state = 'preparing'`,
        [
          context.actor.tenantId,
          context.acquisitionKey,
          skill.id,
          published.revision.id,
          publication.revisionDigest
        ]
      );
      return { resourceId: published.revision.id, acquisitionKey: context.acquisitionKey };
    });
  }

  async prepareRelease(context: StandardResourceContext): Promise<void> {
    await this.withKey(context, async (client) => {
      const row = await this.ownerRow(client, context, 'released');
      if (row.state === 'released') return;
      await client.query(
        `UPDATE standard_skill_owners SET state = 'releasing', updated_at = now()
           WHERE tenant_id = $1 AND acquisition_key = $2 AND state <> 'released'`,
        [context.actor.tenantId, context.acquisitionKey]
      );
      if (row.revision_id) {
        const sealedSkill = JSON.stringify({ skills: [{ revisionId: row.revision_id }] });
        const activeRun = (
          await client.query<{ id: string }>(
            `SELECT id FROM agent_runs
               WHERE tenant_id = $1 AND status IN ('pending', 'running', 'canceling')
                 AND binding @> $2::jsonb
               LIMIT 1`,
            [context.actor.tenantId, sealedSkill]
          )
        ).rows[0];
        if (activeRun)
          throw new StandardResourceDrainPending(
            `Standard skill revision ${row.revision_id} is still used by run ${activeRun.id}`
          );
      }
    });
  }

  async release(context: StandardResourceContext): Promise<void> {
    await this.prepareRelease(context);
    await this.withKey(context, async (client) => {
      const row = await this.ownerRow(client, context, 'released');
      if (row.state === 'released') return;
      let skill;
      try {
        skill = await this.skills.getSkill(context.actor.tenantId, { key: row.skill_key });
      } catch (error) {
        if (!(error instanceof SkillError) || error.code !== 'skill_not_found') throw error;
      }
      if (skill) {
        const revisions = await this.skills.listRevisions(context.actor.tenantId, skill.id);
        const owned = revisions.filter(
          (revision) =>
            revision.id === row.revision_id ||
            (row.revision_id === null &&
              row.manifest_digest !== null &&
              revision.manifestDigest === row.manifest_digest)
        );
        for (const revision of owned) {
          await this.skills.revokeRevision({
            tenantId: context.actor.tenantId,
            revisionId: revision.id,
            reasonCode: 'standard_installation_released',
            actor: context.actor.subjectId
          });
        }
        if (
          revisions.every(
            (revision) => revision.revoked || owned.some((item) => item.id === revision.id)
          )
        )
          await this.skills.archiveSkill(context.actor.tenantId, skill.id);
      }
      await client.query(
        `UPDATE standard_skill_owners SET state = 'released', released_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND acquisition_key = $2 AND state = 'releasing'`,
        [context.actor.tenantId, context.acquisitionKey]
      );
    });
  }
}
