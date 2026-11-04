import type { DocumentContentStore, DocumentContentReference } from './content-store.js';
import type { Pool, PoolClient } from 'pg';
import type { SqliteStatement } from '@keeco/storage';
import {
  documentHandoffState,
  MAX_DOCUMENT_HANDOFF_BYTES,
  type DocumentHandoffSnapshot
} from './handoff.js';
import { DocumentError, documentDigest, type DocumentActor } from './types.js';
import type { DocumentAuthorityHandoffPort } from './store.js';

/** PostgreSQL persistence for the same document history/receipt snapshot as SQLite. */
export function createPgDocumentHandoff(deps: {
  executor(): Pool | PoolClient;
  contentStore(): DocumentContentStore;
  coordinate<T>(actor: DocumentActor, id: string, work: () => Promise<T>): Promise<T>;
  bindAccess: DocumentAuthorityHandoffPort['bindAccess'];
  checkAccess(actor: DocumentActor, id: string, write: boolean): Promise<void>;
}): DocumentAuthorityHandoffPort {
  const conflict = (): never => {
    throw new DocumentError('document_identity_conflict', 'document: handoff identity conflict');
  };
  const validate = (
    actor: DocumentActor,
    id: string,
    snapshot: string
  ): DocumentHandoffSnapshot => {
    documentHandoffState(actor, id, snapshot);
    return JSON.parse(snapshot) as DocumentHandoffSnapshot;
  };
  const assertVacant = async (actor: DocumentActor, id: string) => {
    const result = await deps
      .executor()
      .query(
        `SELECT 1 FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 LIMIT 1`,
        [actor.tenantId, actor.userId, id]
      );
    if (result.rows.length) conflict();
  };
  return {
    bindAccess: deps.bindAccess,
    coordinate: deps.coordinate,
    assertVacant,
    snapshot: (actor, id) =>
      deps.coordinate(actor, id, async () => {
        await deps.checkAccess(actor, id, false);
        const q = deps.executor();
        const params = [actor.tenantId, actor.userId, id];
        const budget = (
          await q.query(
            `SELECT
        coalesce((SELECT sum(4*((coalesce((content_ref->>'bytes')::bigint,octet_length(content))+2)/3)+512) FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3),0) +
        coalesce((SELECT sum(4*((coalesce((content_ref->>'bytes')::bigint,octet_length(content))+2)/3)+octet_length(metadata::text)+512) FROM document_proposals WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3),0) +
        coalesce((SELECT sum(octet_length(response::text)+512) FROM document_receipts WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3),0) AS bytes`,
            params
          )
        ).rows[0];
        if (Number(budget.bytes) > MAX_DOCUMENT_HANDOFF_BYTES)
          throw new DocumentError(
            'document_invalid',
            'document: handoff snapshot exceeds material limit'
          );
        const revisions = (
          await q.query(
            `SELECT version,content,content_ref,content_digest,format,source_name,created_at FROM document_revisions
        WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY version LIMIT 257`,
            params
          )
        ).rows;
        const proposals = (
          await q.query(
            `SELECT proposal_id,base_version,proposal_digest,content,content_ref,metadata,status FROM document_proposals
        WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY proposal_id LIMIT 129`,
            params
          )
        ).rows;
        const receipts = (
          await q.query(
            `SELECT request_key,request_digest,response FROM document_receipts
        WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY request_key LIMIT 257`,
            params
          )
        ).rows;
        const snapshot = JSON.stringify({
          version: 1,
          documentId: id,
          revisions: await Promise.all(
            revisions.map(async (r) => ({
              version: Number(r.version),
              content: (r.content_ref
                ? await deps.contentStore().get(actor, id, r.content_ref)
                : (r.content as Buffer)
              ).toString('base64'),
              digest: r.content_digest,
              format: r.format,
              sourceName: r.source_name,
              recordedAt: new Date(r.created_at).toISOString()
            }))
          ),
          proposals: await Promise.all(
            proposals.map(async (r) => ({
              id: r.proposal_id,
              baseVersion: Number(r.base_version),
              digest: r.proposal_digest,
              content: (r.content_ref
                ? await deps.contentStore().get(actor, id, r.content_ref)
                : (r.content as Buffer)
              ).toString('base64'),
              metadata: r.metadata,
              status: r.status
            }))
          ),
          receipts: receipts.map((r) => ({
            key: r.request_key,
            digest: r.request_digest,
            response: r.response
          }))
        });
        validate(actor, id, snapshot);
        return snapshot;
      }),
    stage: async (actor, id, transferId, snapshot) => {
      validate(actor, id, snapshot);
      const digest = documentDigest(Buffer.from(snapshot));
      const reference = await deps.contentStore().put(actor, id, Buffer.from(snapshot));
      const result = await deps.executor().query(
        `INSERT INTO document_handoff_staging(transfer_id,tenant_id,owner_user_id,document_id,digest,snapshot)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
        WHERE document_handoff_staging.tenant_id=excluded.tenant_id AND document_handoff_staging.owner_user_id=excluded.owner_user_id
        AND document_handoff_staging.document_id=excluded.document_id AND document_handoff_staging.digest=excluded.digest RETURNING transfer_id`,
        [transferId, actor.tenantId, actor.userId, id, digest, JSON.stringify(reference)]
      );
      if (result.rowCount !== 1) conflict();
      return digest;
    },
    activation: async (actor, id, transferId, digest) => {
      const row = (
        await deps.executor().query(
          `SELECT snapshot FROM document_handoff_staging
        WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND document_id=$4 AND digest=$5`,
          [transferId, actor.tenantId, actor.userId, id, digest]
        )
      ).rows[0];
      if (!row)
        throw new DocumentError('document_not_found', 'document: handoff staging unavailable');
      const stored = JSON.parse(row.snapshot) as DocumentContentReference;
      const snapshot =
        stored.storage === 'document-object-v1'
          ? new TextDecoder().decode(await deps.contentStore().get(actor, id, stored))
          : String(row.snapshot);
      if (documentDigest(Buffer.from(snapshot)) !== digest) conflict();
      const data = validate(actor, id, snapshot);
      await assertVacant(actor, id);
      const prefix = [actor.tenantId, actor.userId, id];
      const statements: SqliteStatement[] = [];
      for (const r of data.revisions)
        statements.push({
          sql: 'INSERT INTO document_revisions(tenant_id,owner_user_id,document_id,version,content_ref,content_digest,format,source_name,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          params: [
            ...prefix,
            r.version,
            JSON.stringify(
              await deps.contentStore().put(actor, id, Buffer.from(r.content, 'base64'))
            ),
            r.digest,
            r.format,
            r.sourceName,
            r.recordedAt
          ],
          expectRows: 1
        });
      for (const p of data.proposals)
        statements.push({
          sql: 'INSERT INTO document_proposals(tenant_id,owner_user_id,document_id,proposal_id,base_version,proposal_digest,content_ref,metadata,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          params: [
            ...prefix,
            p.id,
            p.baseVersion,
            p.digest,
            JSON.stringify(
              await deps.contentStore().put(actor, id, Buffer.from(p.content, 'base64'))
            ),
            JSON.stringify(p.metadata),
            p.status
          ],
          expectRows: 1
        });
      for (const r of data.receipts)
        statements.push({
          sql: 'INSERT INTO document_receipts(tenant_id,owner_user_id,document_id,request_key,request_digest,response) VALUES($1,$2,$3,$4,$5,$6)',
          params: [...prefix, r.key, r.digest, JSON.stringify(r.response)],
          expectRows: 1
        });
      statements.push({
        sql: 'DELETE FROM document_handoff_staging WHERE transfer_id=$1',
        params: [transferId],
        expectRows: 1
      });
      return statements;
    },
    discard: async (actor, transferId) => {
      await deps
        .executor()
        .query(
          'DELETE FROM document_handoff_staging WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3',
          [transferId, actor.tenantId, actor.userId]
        );
    }
  };
}
