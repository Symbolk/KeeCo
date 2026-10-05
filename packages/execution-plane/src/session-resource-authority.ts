import type { Pool } from 'pg';
import type { ArtifactService } from '@keeco/artifacts';
import type { ResourceAuthority, ResourceDescription, SessionActorRef } from '@keeco/session';
import { FORMATS, isOfficeFormat } from '@keeco/office';

/**
 * US09 production ResourceAuthority for session delivery manifests. Bytes
 * and versions stay in their OWN authorities — this adapter only resolves
 * (tenantId, resourceId, versionRef) against them:
 *
 * - `document:{id}` + `v{N}` → document_revisions (the same table the
 *   receipts projection reads; the owner is discovered from the revision
 *   rows themselves because that table IS the version authority). The DB
 *   stores bare hex digests; the manifest world speaks `sha256:{hex}`.
 * - `artifact:{id}` (or a bare artifact id) + its digest or `v1` → the
 *   immutable artifacts byte store. Unknown versions and foreign owners
 *   never describe as readable content.
 */

const DOCUMENT_PREFIX = 'document:';
const ARTIFACT_PREFIX = 'artifact:';
const VERSION_REF = /^v([1-9][0-9]{0,15})$/;
const MAX_RESOURCE_BYTES = 64 * 1024 * 1024;

export class PgSessionResourceAuthority implements ResourceAuthority {
  constructor(
    private readonly pool: Pool,
    private readonly artifacts: ArtifactService | null
  ) {}

  async describe(input: {
    tenantId: string;
    actor?: SessionActorRef;
    resourceId: string;
    versionRef: string;
  }): Promise<ResourceDescription | null> {
    if (input.actor?.type !== 'human') return null;
    if (input.resourceId.startsWith(DOCUMENT_PREFIX)) {
      const version = VERSION_REF.exec(input.versionRef);
      if (!version) return null;
      const row = await this.pool.query<{
        content_digest: string;
        octet: string;
        source_name: string;
        format: string;
      }>(
        `SELECT content_digest, octet_length(content)::text AS octet, source_name, format
         FROM document_revisions
         WHERE tenant_id=$1 AND document_id=$2 AND version=$3 AND owner_user_id=$4
         LIMIT 1`,
        [
          input.tenantId,
          input.resourceId.slice(DOCUMENT_PREFIX.length),
          Number(version[1]),
          input.actor.id
        ]
      );
      const revision = row.rows[0];
      return revision
        ? {
            digest: `sha256:${revision.content_digest}`,
            contentLength: Number(revision.octet),
            ...(revision.source_name ? { name: revision.source_name } : {}),
            ...(isOfficeFormat(revision.format)
              ? { mediaType: FORMATS[revision.format].mediaType }
              : {}),
            documentId: input.resourceId.slice(DOCUMENT_PREFIX.length)
          }
        : null;
    }
    const artifactId = input.resourceId.startsWith(ARTIFACT_PREFIX)
      ? input.resourceId.slice(ARTIFACT_PREFIX.length)
      : input.resourceId;
    // Unknown/gone/deleted rows describe as null — a manifest can never pin
    // a version the authority cannot produce bytes for.
    const record = await this.artifacts?.get(input.tenantId, artifactId).catch(() => null);
    if (
      !record ||
      record.status !== 'available' ||
      record.digest === null ||
      record.createdBy !== input.actor.id
    )
      return null;
    if (input.versionRef !== record.digest && input.versionRef !== 'v1') return null;
    return {
      digest: record.digest,
      contentLength: record.sizeBytes,
      name: record.name,
      mediaType: record.mediaType
    };
  }

  async read(input: {
    tenantId: string;
    actor?: SessionActorRef;
    resourceId: string;
    versionRef: string;
  }): Promise<Uint8Array> {
    const described = input.actor?.type === 'human' ? await this.describe(input) : null;
    if (!described || !input.actor) throw new Error('resource_not_authorized');
    if (described.contentLength > MAX_RESOURCE_BYTES) throw new Error('resource_too_large');
    if (input.resourceId.startsWith(DOCUMENT_PREFIX)) {
      const version = VERSION_REF.exec(input.versionRef);
      if (!version) throw new Error(`unknown version ${input.resourceId}@${input.versionRef}`);
      const row = await this.pool.query<{ content: Buffer }>(
        `SELECT content FROM document_revisions
         WHERE tenant_id=$1 AND document_id=$2 AND version=$3 AND owner_user_id=$4
         LIMIT 1`,
        [
          input.tenantId,
          input.resourceId.slice(DOCUMENT_PREFIX.length),
          Number(version[1]),
          input.actor.id
        ]
      );
      const revision = row.rows[0];
      if (!revision) throw new Error(`unknown version ${input.resourceId}@${input.versionRef}`);
      return new Uint8Array(revision.content);
    }
    const artifactId = input.resourceId.startsWith(ARTIFACT_PREFIX)
      ? input.resourceId.slice(ARTIFACT_PREFIX.length)
      : input.resourceId;
    if (!this.artifacts) throw new Error('artifact_authority_unavailable');
    const { reader } = await this.artifacts.openReader(input.tenantId, artifactId);
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const next = await reader.next();
        if (next.done) break;
        total += next.value.byteLength;
        if (total > MAX_RESOURCE_BYTES) throw new Error('resource_too_large');
        chunks.push(next.value);
      }
    } finally {
      // The release contract is confirmed by close(), not assumed.
      await reader.close();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }
}
