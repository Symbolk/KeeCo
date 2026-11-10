import type { Pool, PoolClient } from 'pg';
import {
  CollaborationResourceError,
  sameResourceSource,
  type CollaborationReadActor,
  type CollaborationResource,
  type CollaborationResourceStore,
  type ResourceQuery,
  type ResourceSources,
  type ResourceSource,
  type ResourceWrite,
  type SaveResourceRequest
} from './collaboration-legacy-vocabulary.js';
import { DocumentError, type DocumentStore } from '@keeco/document';
import type { DocumentHostAttachments } from '../../../packages/execution-plane/src/document-attachments.js';

type Snapshot = { snapshot: CollaborationResource };
export interface DocumentResourceRevision {
  tenantId: string;
  ownerUserId: string;
  documentId: string;
  version: number;
}
const fail = (code: CollaborationResourceError['code']): never => {
  throw new CollaborationResourceError(code);
};

/** Transactional catalog integration; Document and artifact stores retain byte authority. */
export class PgCollaborationResources implements CollaborationResourceStore {
  constructor(private readonly pool: Pool) {}

  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const value = await fn(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async authorize(
    client: PoolClient,
    actor: CollaborationReadActor,
    cid: string,
    write: boolean
  ) {
    const scope = await client.query(
      `SELECT s.id FROM sessions s JOIN session_aliases a ON a.session_id=s.id AND a.tenant_id=s.tenant_id
       WHERE s.tenant_id=$1 AND a.source_kind='collaboration' AND a.source_id=$2 FOR ${write ? 'NO KEY UPDATE' : 'SHARE'} OF s`,
      [actor.tenantId, cid]
    );
    if (!scope.rowCount) fail('collaboration_access_denied');
    const member = await client.query<{ role: string }>(
      `SELECT m.role FROM session_memberships m JOIN session_aliases a ON a.session_id=m.session_id AND a.tenant_id=m.tenant_id
       WHERE a.source_kind='collaboration' AND a.source_id=$1 AND a.tenant_id=$3
       AND m.principal_type='human' AND m.principal_id=$2 AND m.status='active'
       AND (m.history_grant OR m.role='owner') FOR SHARE OF m`,
      [cid, actor.userId, actor.tenantId]
    );
    if (!member.rows[0] || (write && !['owner', 'editor'].includes(member.rows[0].role)))
      fail('collaboration_access_denied');
  }

  private async receipt(
    client: PoolClient,
    actor: CollaborationReadActor,
    request: SaveResourceRequest,
    digest: string,
    commandKind: 'manual' | 'automatic' = 'manual'
  ) {
    const row = (
      await client.query<{ digest: string; result: CollaborationResource }>(
        `SELECT digest,result FROM collaboration_resource_commands WHERE tenant_id=$1 AND collaboration_id=$2 AND actor_id=$3 AND request_id=$4 AND command_kind=$5`,
        [actor.tenantId, request.collaborationId, actor.userId, request.requestId, commandKind]
      )
    ).rows[0];
    if (row && row.digest !== digest) fail('resource_conflict');
    return row?.result ?? null;
  }

  private async previous(client: PoolClient, tenantId: string, cid: string, id: string) {
    return (
      (
        await client.query<Snapshot>(
          `SELECT snapshot FROM collaboration_resources WHERE tenant_id=$1 AND collaboration_id=$2 AND id=$3`,
          [tenantId, cid, id]
        )
      ).rows[0]?.snapshot ?? null
    );
  }

  preflight(
    actor: CollaborationReadActor,
    request: SaveResourceRequest,
    id: string,
    digest: string,
    commandKind: 'manual' | 'automatic' = 'manual'
  ) {
    return this.transaction(async (client) => {
      await this.authorize(client, actor, request.collaborationId, true);
      return {
        replay: await this.receipt(client, actor, request, digest, commandKind),
        previous: await this.previous(client, actor.tenantId, request.collaborationId, id)
      };
    });
  }

  save(write: ResourceWrite): Promise<CollaborationResource> {
    return this.transaction(async (client) => {
      const { actor, request: r, id, digest, source, sourceOwnerId } = write;
      await this.authorize(client, actor, r.collaborationId, true);
      const replay = await this.receipt(
        client,
        actor,
        r,
        digest,
        write.automatic ? 'automatic' : 'manual'
      );
      if (replay) return replay;
      const previous = await this.previous(client, actor.tenantId, r.collaborationId, id);
      if (!write.automatic && (previous?.revision ?? 0) !== r.expectedRevision)
        fail('resource_conflict');
      if (
        previous &&
        (previous.sourceOwnerId !== sourceOwnerId ||
          (!write.automatic && source.version < previous.source.version) ||
          (source.version === previous.source.version && source.digest !== previous.source.digest))
      )
        fail('resource_conflict');
      if (
        previous &&
        !sameResourceSource(previous.source, source) &&
        previous.sourceOwnerId !== actor.userId
      )
        fail('collaboration_access_denied');
      if (write.automatic && previous) {
        if (previous.status === 'archived' || source.version <= previous.source.version)
          return previous;
        // Preserve human organization and bindings when advancing the source revision.
        Object.assign(r, {
          type: previous.type,
          title: previous.title === previous.source.name ? source.name : previous.title,
          summary: previous.summary,
          status: previous.status,
          folderPath: previous.folderPath,
          tags: previous.tags,
          matterId: previous.matterId,
          derivedFromId: previous.derivedFromId
        });
      }
      const nextRevision = (previous?.revision ?? 0) + 1;
      if (!Number.isSafeInteger(nextRevision)) fail('resource_conflict');
      if (
        r.derivedFromId &&
        (r.derivedFromId === id ||
          !(await this.previous(client, actor.tenantId, r.collaborationId, r.derivedFromId)))
      )
        fail('resource_invalid');
      if (r.matterId) {
        // Lock the current binding and membership through commit, including concurrent revocation.
        const links = await client.query(
          `SELECT b.id FROM collaboration_matter_bindings b JOIN matter_members m
           ON m.tenant_id=b.tenant_id AND m.matter_id=b.matter_id
           WHERE b.tenant_id=$1 AND b.collaboration_id=$2 AND b.matter_id=$3 AND b.state='active'
           AND m.principal_type='human' AND m.principal_id=$4 AND m.status='active' FOR SHARE OF b,m`,
          [actor.tenantId, r.collaborationId, r.matterId, actor.userId]
        );
        if (!links.rowCount) fail('resource_invalid');
      }
      const now = new Date().toISOString();
      const item: CollaborationResource = {
        id,
        collaborationId: r.collaborationId,
        kind: r.kind,
        type: r.type,
        title: r.title,
        summary: r.summary,
        status: r.status,
        folderPath: r.folderPath,
        tags: r.tags,
        ...(r.matterId ? { matterId: r.matterId } : {}),
        ...(r.derivedFromId ? { derivedFromId: r.derivedFromId } : {}),
        source,
        sourceOwnerId,
        revision: nextRevision,
        createdBy: previous?.createdBy ?? actor.userId,
        updatedBy: actor.userId,
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
        ...(previous?.runId ? { runId: previous.runId } : {}),
        ...(previous?.activityId ? { activityId: previous.activityId } : {}),
        ...(write.automatic
          ? { runId: write.automatic.runId, activityId: write.automatic.activityId }
          : {})
      };
      const json = JSON.stringify(item);
      await client.query(
        `INSERT INTO collaboration_resources (tenant_id,collaboration_id,id,kind,source_kind,source_id,revision,snapshot,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
         ON CONFLICT (tenant_id,collaboration_id,id) DO UPDATE SET revision=EXCLUDED.revision,snapshot=EXCLUDED.snapshot,updated_at=EXCLUDED.updated_at`,
        [
          actor.tenantId,
          r.collaborationId,
          id,
          r.kind,
          source.kind,
          source.id,
          item.revision,
          json,
          now
        ]
      );
      await client.query(
        `INSERT INTO collaboration_resource_revisions (tenant_id,collaboration_id,resource_id,revision,snapshot) VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [actor.tenantId, r.collaborationId, id, item.revision, json]
      );
      await client.query(
        `INSERT INTO collaboration_resource_commands (tenant_id,collaboration_id,actor_id,request_id,digest,result,command_kind) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
        [
          actor.tenantId,
          r.collaborationId,
          actor.userId,
          r.requestId,
          digest,
          json,
          write.automatic ? 'automatic' : 'manual'
        ]
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1,0))",
        [r.collaborationId]
      );
      await client.query(
        `INSERT INTO collaboration_events (collaboration_id,seq,type,payload,occurred_at)
         VALUES ($1,(SELECT COALESCE(MAX(seq),0)+1 FROM collaboration_events WHERE collaboration_id=$1),'collaboration.resource.updated',$2::jsonb,$3)`,
        [
          r.collaborationId,
          JSON.stringify({ resourceId: id, revision: item.revision, kind: item.kind }),
          now
        ]
      );
      return item;
    });
  }

  /**
   * Advances only resources already linked to this owner's immutable Document.
   * A Document revision never creates a new collaboration share or changes human
   * organization. Replaying the same job is harmless after a crash.
   */
  advanceDocumentRevision(event: DocumentResourceRevision, limit = 32): Promise<boolean> {
    return this.transaction(async (client) => {
      const revision = (
        await client.query<{ content_digest: string; source_name: string }>(
          `SELECT content_digest,source_name FROM document_revisions
           WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND version=$4`,
          [event.tenantId, event.ownerUserId, event.documentId, event.version]
        )
      ).rows[0];
      if (!revision) throw new Error('Document resource projection lost its revision');
      const rows = await client.query<Snapshot>(
        `SELECT snapshot FROM collaboration_resources
         WHERE tenant_id=$1 AND source_kind='document' AND source_id=$2
           AND snapshot->>'sourceOwnerId'=$3
           AND snapshot->>'status'<>'archived'
           AND (snapshot->'source'->>'version')::bigint<$4
         ORDER BY collaboration_id,id LIMIT $5 FOR UPDATE`,
        [event.tenantId, event.documentId, event.ownerUserId, event.version, limit]
      );
      for (const { snapshot: previous } of rows.rows) {
        if (previous.revision >= Number.MAX_SAFE_INTEGER) throw new Error('Resource revision full');
        const now = new Date().toISOString();
        const name = revision.source_name || previous.source.name;
        const item: CollaborationResource = {
          ...previous,
          title: previous.title === previous.source.name ? name : previous.title,
          source: {
            ...previous.source,
            version: event.version,
            digest: `sha256:${revision.content_digest}`,
            name
          },
          revision: previous.revision + 1,
          updatedBy: event.ownerUserId,
          updatedAt: now
        };
        const json = JSON.stringify(item);
        const updated = await client.query(
          `UPDATE collaboration_resources SET revision=$4,snapshot=$5::jsonb,updated_at=$6
           WHERE tenant_id=$1 AND collaboration_id=$2 AND id=$3 AND revision=$7`,
          [
            event.tenantId,
            previous.collaborationId,
            previous.id,
            item.revision,
            json,
            now,
            previous.revision
          ]
        );
        if (updated.rowCount !== 1) throw new Error('Resource revision changed during projection');
        await client.query(
          `INSERT INTO collaboration_resource_revisions
             (tenant_id,collaboration_id,resource_id,revision,snapshot)
           VALUES ($1,$2,$3,$4,$5::jsonb)`,
          [event.tenantId, previous.collaborationId, previous.id, item.revision, json]
        );
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1,0))",
          [previous.collaborationId]
        );
        await client.query(
          `INSERT INTO collaboration_events (collaboration_id,seq,type,payload,occurred_at)
           VALUES ($1,(SELECT COALESCE(MAX(seq),0)+1 FROM collaboration_events WHERE collaboration_id=$1),'collaboration.resource.updated',$2::jsonb,$3)`,
          [
            previous.collaborationId,
            JSON.stringify({ resourceId: previous.id, revision: item.revision, kind: item.kind }),
            now
          ]
        );
      }
      return rows.rows.length < limit;
    });
  }

  list(actor: CollaborationReadActor, query: ResourceQuery) {
    return this.transaction(async (client) => {
      await this.authorize(client, actor, query.collaborationId, false);
      const where = `tenant_id=$1 AND collaboration_id=$2 AND ($3='' OR kind=$3)
        AND ($4='' OR strpos(lower(snapshot->>'title'),lower($4))>0 OR strpos(lower(snapshot->>'summary'),lower($4))>0)`;
      const args = [actor.tenantId, query.collaborationId, query.kind, query.query];
      const total = Number(
        (
          await client.query<{ total: string }>(
            `SELECT count(*) AS total FROM collaboration_resources WHERE ${where}`,
            args
          )
        ).rows[0]!.total
      );
      const rows = await client.query<Snapshot>(
        `SELECT snapshot FROM collaboration_resources WHERE ${where} ORDER BY updated_at DESC,id LIMIT $5 OFFSET $6`,
        [...args, query.limit, query.offset]
      );
      return {
        data: rows.rows.map((row) => row.snapshot),
        total,
        hasMore: query.offset + rows.rowCount! < total
      };
    });
  }

  history(
    actor: CollaborationReadActor,
    collaborationId: string,
    resourceId: string,
    before: number
  ) {
    return this.transaction(async (client) => {
      await this.authorize(client, actor, collaborationId, false);
      if (!(await this.previous(client, actor.tenantId, collaborationId, resourceId)))
        fail('resource_not_found');
      const rows = await client.query<Snapshot>(
        `SELECT snapshot FROM collaboration_resource_revisions WHERE tenant_id=$1 AND collaboration_id=$2 AND resource_id=$3 AND ($4::bigint=0 OR revision<$4) ORDER BY revision DESC LIMIT 50`,
        [actor.tenantId, collaborationId, resourceId, before]
      );
      return rows.rows.map((row) => row.snapshot);
    });
  }
}

export class DocumentResourceSources implements ResourceSources {
  constructor(
    private readonly documents: DocumentStore,
    private readonly attachments: Pick<DocumentHostAttachments, 'metadata'> | null
  ) {}
  async verify(actor: CollaborationReadActor, source: ResourceSource): Promise<ResourceSource> {
    try {
      if (source.kind === 'document') {
        const metadata = await this.documents.readRevisionMetadata(
          actor,
          source.id,
          source.version
        );
        if (
          metadata.actor.tenantId !== actor.tenantId ||
          metadata.actor.userId !== actor.userId ||
          metadata.documentId !== source.id ||
          metadata.version !== source.version ||
          `sha256:${metadata.digest.replace(/^sha256:/, '')}` !== source.digest
        )
          fail('resource_invalid');
        return { ...source, mediaType: '', sizeBytes: 0 };
      }
      if (!this.attachments) throw new Error('Attachment authority unavailable');
      const metadata = await this.attachments.metadata(actor, source.id);
      if (metadata.digest !== source.digest) fail('resource_invalid');
      return {
        ...source,
        name: metadata.name,
        mediaType: metadata.mediaType,
        sizeBytes: metadata.sizeBytes
      };
    } catch (error) {
      if (
        error instanceof DocumentError &&
        ['document_not_found', 'document_invalid'].includes(error.code)
      )
        fail('resource_invalid');
      throw error;
    }
  }
}
