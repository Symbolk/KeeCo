import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import {
  DocumentError,
  validActor,
  validDocumentDigest,
  validDocumentDraftSnapshot,
  validDocumentRevision,
  validId,
  validReceipt,
  validateCommitRequest,
  type DocumentActor,
  type DocumentDraftSnapshot,
  type DocumentCommitRequest,
  type DocumentCommitResult,
  type DocumentFormat,
  type DocumentProposal,
  type DocumentReceipt,
  type DocumentRevision,
  type DocumentRevisionMetadata,
  type ProposalStatus
} from './types.js';
import type { DocumentStore, DocumentTransaction } from './store.js';
import {
  newDocumentOperation,
  type DocumentOperation,
  type DocumentOperationDetails
} from './operations.js';

async function operationRows(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  clause: string,
  values: unknown[]
): Promise<DocumentOperation[]> {
  const result = await q.query(
    `SELECT operation_id,base_version,base_digest,result_version,result_digest,details,created_at FROM document_operations WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ${clause}`,
    [actor.tenantId, actor.userId, documentId, ...values]
  );
  return result.rows.map(
    (row) =>
      ({
        ...row.details,
        id: row.operation_id,
        documentId,
        baseVersion: Number(row.base_version),
        baseDigest: row.base_digest,
        resultVersion: Number(row.result_version),
        resultDigest: row.result_digest,
        createdAt: new Date(row.created_at)
      }) as DocumentOperation
  );
}

/**
 * PostgreSQL document store (P14 batch 1), ported from the legacy Go
 * `document/repository/postgres/store.go`. Serialization per (tenant, owner,
 * document) uses pg_advisory_xact_lock keyed by the first 8 bytes of
 * sha256(tenant  owner  document) exactly like the legacy store.
 * databaseMutationError: 23503/23505 → conflict, 23514/22001 → invalid.
 */

interface RevisionRow extends QueryResultRow {
  version: string;
  content: Buffer;
  content_digest: string;
  format: string;
  source_name: string;
}

interface DraftSnapshotRow extends QueryResultRow {
  snapshot_id: string;
  base_version: string;
  base_digest: string;
  draft_sequence: string;
  content: Buffer;
  content_digest: string;
  format: string;
  source_name: string;
  created_at: Date;
  expires_at: Date;
}

async function readDraftSnapshotRow(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  id: string
): Promise<DocumentDraftSnapshot> {
  const result = await q.query<DraftSnapshotRow>(
    `SELECT snapshot_id,base_version,base_digest,draft_sequence,content,content_digest,format,source_name,created_at,expires_at
    FROM document_draft_snapshots WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND snapshot_id=$4 AND expires_at > now()`,
    [actor.tenantId, actor.userId, documentId, id]
  );
  const row = result.rows[0];
  if (!row)
    throw new DocumentError('document_not_found', 'document: draft snapshot not found or expired');
  const snapshot: DocumentDraftSnapshot = {
    id: row.snapshot_id,
    documentId,
    baseVersion: Number(row.base_version),
    baseDigest: row.base_digest,
    draftSequence: Number(row.draft_sequence),
    content: row.content,
    digest: row.content_digest,
    format: row.format as DocumentFormat,
    sourceName: row.source_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  };
  if (!validDocumentDraftSnapshot(snapshot))
    throw new DocumentError('document_invalid', 'document: invalid draft snapshot');
  return snapshot;
}

interface ProposalRow extends QueryResultRow {
  proposal_id: string;
  base_version: string;
  proposal_digest: string;
  content: Buffer;
  metadata: unknown;
  status: ProposalStatus;
}

interface ReceiptRow extends QueryResultRow {
  request_digest: string;
  response: unknown;
}

interface RevisionMetadataRow extends QueryResultRow {
  version: string;
  content_digest: string;
  created_at: Date;
}

const toRevision = (documentId: string, row: RevisionRow): DocumentRevision => ({
  id: documentId,
  version: Number(row.version),
  content: row.content,
  digest: row.content_digest,
  format: row.format as DocumentFormat,
  sourceName: row.source_name
});

const toProposal = (row: ProposalRow): DocumentProposal => ({
  id: row.proposal_id,
  baseVersion: Number(row.base_version),
  digest: row.proposal_digest,
  content: row.content,
  metadata: row.metadata,
  status: row.status
});

const toReceipt = (key: string, row: ReceiptRow): DocumentReceipt => ({
  key,
  digest: row.request_digest,
  response: row.response
});

/** Legacy advisory lock key: first 8 bytes of sha256(tenant\0owner\0document), big-endian. */
export function documentTransactionLockKey(actor: DocumentActor, documentId: string): bigint {
  const sum = createHash('sha256')
    .update(`${actor.tenantId} ${actor.userId} ${documentId}`, 'utf8')
    .digest();
  return sum.readBigInt64BE(0);
}
const lockKey = documentTransactionLockKey;

function databaseMutationError(error: unknown): never {
  const pgError = error as { code?: string };
  switch (pgError.code) {
    case '23503':
    case '23505':
      throw new DocumentError('document_version_conflict', 'document: version conflict');
    case '23514':
    case '22001':
      throw new DocumentError('document_invalid', 'document: invalid request');
    default:
      throw error;
  }
}

interface Querier {
  query: Pool['query'];
}

async function readRevision(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  version: number
): Promise<DocumentRevision> {
  const result = await q.query<RevisionRow>(
    `SELECT version, content, content_digest, format, source_name
       FROM document_revisions
      WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3
        AND ($4::bigint = 0 OR version = $4)
      ORDER BY version DESC LIMIT 1`,
    [actor.tenantId, actor.userId, documentId, version]
  );
  const row = result.rows[0];
  if (!row) throw new DocumentError('document_not_found', 'document: not found');
  const document = toRevision(documentId, row);
  if (!validDocumentRevision(document))
    throw new DocumentError('document_invalid', 'document: invalid request');
  return document;
}

async function readProposalRow(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  proposalId: string
): Promise<DocumentProposal> {
  const result = await q.query<ProposalRow>(
    `SELECT proposal_id, base_version, proposal_digest, content, metadata, status
       FROM document_proposals
      WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3 AND proposal_id = $4`,
    [actor.tenantId, actor.userId, documentId, proposalId]
  );
  const row = result.rows[0];
  if (!row) throw new DocumentError('document_not_found', 'document: not found');
  return toProposal(row);
}

async function listProposalRows(
  q: Querier,
  actor: DocumentActor,
  documentId: string
): Promise<DocumentProposal[]> {
  const result = await q.query<ProposalRow>(
    `SELECT proposal_id, base_version, proposal_digest, content, metadata, status
       FROM document_proposals
      WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3
      ORDER BY (status = 'pending') DESC, base_version DESC, proposal_id
      LIMIT 50`,
    [actor.tenantId, actor.userId, documentId]
  );
  return result.rows.map(toProposal);
}

class PgDocumentTransaction implements DocumentTransaction {
  async operation(id: string): Promise<DocumentOperation> {
    const row = (
      await operationRows(this.q, this.actor, this.documentId, 'AND operation_id=$4', [id])
    )[0];
    if (!row) throw new DocumentError('document_not_found', 'document: operation not found');
    return row;
  }
  async operationByVersion(version: number) {
    return (
      await operationRows(this.q, this.actor, this.documentId, 'AND result_version=$4', [version])
    )[0];
  }
  async revertingOperation(id: string) {
    return (
      await operationRows(this.q, this.actor, this.documentId, 'AND reverts_operation_id=$4', [id])
    )[0];
  }
  operations(beforeVersion?: number) {
    return operationRows(
      this.q,
      this.actor,
      this.documentId,
      'AND ($4::bigint IS NULL OR result_version<$4) ORDER BY result_version DESC LIMIT 50',
      [beforeVersion ?? null]
    );
  }
  draftSnapshot(id: string): Promise<DocumentDraftSnapshot> {
    return readDraftSnapshotRow(this.q, this.actor, this.documentId, id);
  }

  async saveDraftSnapshot(snapshot: DocumentDraftSnapshot): Promise<void> {
    if (
      !validDocumentDraftSnapshot(snapshot) ||
      snapshot.documentId !== this.documentId ||
      snapshot.baseVersion !== this.currentRevision.version ||
      snapshot.baseDigest !== this.currentRevision.digest ||
      (this.currentRevision.format !== '' && snapshot.format !== this.currentRevision.format) ||
      snapshot.sourceName !== this.currentRevision.sourceName
    )
      throw new DocumentError('document_version_conflict', 'document: snapshot baseline conflict');
    await this.q.query(
      'DELETE FROM document_draft_snapshots WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND expires_at<=now()',
      [this.actor.tenantId, this.actor.userId, this.documentId]
    );
    const count = await this.q.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM document_draft_snapshots WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3',
      [this.actor.tenantId, this.actor.userId, this.documentId]
    );
    if (Number(count.rows[0]?.count ?? 0) >= 8)
      throw new DocumentError('document_invalid', 'document: draft snapshot capacity reached');
    await this.q.query(
      `INSERT INTO document_draft_snapshots(tenant_id,owner_user_id,document_id,snapshot_id,base_version,base_digest,draft_sequence,content,content_digest,format,source_name,created_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        this.actor.tenantId,
        this.actor.userId,
        this.documentId,
        snapshot.id,
        snapshot.baseVersion,
        snapshot.baseDigest,
        snapshot.draftSequence,
        snapshot.content,
        snapshot.digest,
        snapshot.format,
        snapshot.sourceName,
        snapshot.createdAt,
        snapshot.expiresAt
      ]
    );
  }
  constructor(
    protected readonly q: Querier,
    protected readonly actor: DocumentActor,
    protected readonly documentId: string,
    protected currentRevision: DocumentRevision
  ) {}

  current(): DocumentRevision {
    return { ...this.currentRevision, content: Buffer.from(this.currentRevision.content) };
  }

  revision(version: number): Promise<DocumentRevision> {
    return readRevision(this.q, this.actor, this.documentId, version);
  }

  async commit(
    document: DocumentRevision,
    details: DocumentOperationDetails = { kind: 'host_commit', source: 'host' }
  ): Promise<void> {
    const format = document.format === '' ? this.currentRevision.format : document.format;
    const sourceName =
      document.sourceName === '' ? this.currentRevision.sourceName : document.sourceName;
    const next = { ...document, format, sourceName };
    if (
      next.id !== this.documentId ||
      next.version !== this.currentRevision.version + 1 ||
      !validDocumentRevision(next) ||
      (this.currentRevision.format !== '' && next.format !== this.currentRevision.format) ||
      (this.currentRevision.sourceName !== '' &&
        next.sourceName !== this.currentRevision.sourceName)
    )
      throw new DocumentError('document_version_conflict', 'document: version conflict');
    const operation = newDocumentOperation(this.currentRevision, next, details);
    if (details.revertsOperationId) {
      await this.operation(details.revertsOperationId);
      if (await this.revertingOperation(details.revertsOperationId))
        throw new DocumentError(
          'document_version_conflict',
          'document: operation already reverted'
        );
    }
    await this.q.query(
      `INSERT INTO document_revisions
         (tenant_id, owner_user_id, document_id, version, content, content_digest, format, source_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        this.actor.tenantId,
        this.actor.userId,
        next.id,
        next.version,
        next.content,
        next.digest,
        next.format,
        next.sourceName
      ]
    );
    await this.q.query(
      'INSERT INTO document_operations(tenant_id,owner_user_id,document_id,operation_id,base_version,base_digest,result_version,result_digest,details,reverts_operation_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [
        this.actor.tenantId,
        this.actor.userId,
        this.documentId,
        operation.id,
        operation.baseVersion,
        operation.baseDigest,
        operation.resultVersion,
        operation.resultDigest,
        JSON.stringify(details),
        details.revertsOperationId ?? null,
        operation.createdAt
      ]
    );
    this.currentRevision = next;
  }

  proposal(id: string): Promise<DocumentProposal> {
    return readProposalRow(this.q, this.actor, this.documentId, id);
  }

  proposals(): Promise<DocumentProposal[]> {
    return listProposalRows(this.q, this.actor, this.documentId);
  }

  async saveProposal(proposal: DocumentProposal): Promise<void> {
    if (proposal.status === 'pending') {
      await this.q.query(
        `INSERT INTO document_proposals
           (tenant_id, owner_user_id, document_id, proposal_id, base_version,
            proposal_digest, content, metadata, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          this.actor.tenantId,
          this.actor.userId,
          this.documentId,
          proposal.id,
          proposal.baseVersion,
          proposal.digest,
          proposal.content,
          JSON.stringify(proposal.metadata),
          proposal.status
        ]
      );
      return;
    }
    if (
      proposal.status !== 'committed' &&
      proposal.status !== 'partially_committed' &&
      proposal.status !== 'rejected'
    )
      throw new DocumentError('document_invalid', 'document: invalid request');
    const result = await this.q.query(
      `UPDATE document_proposals SET status = $5
        WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3
          AND proposal_id = $4 AND status = 'pending'`,
      [this.actor.tenantId, this.actor.userId, this.documentId, proposal.id, proposal.status]
    );
    if (result.rowCount !== 1)
      throw new DocumentError('document_version_conflict', 'document: version conflict');
  }
}

class PgObserveTransaction extends PgDocumentTransaction {
  override saveDraftSnapshot(): Promise<void> {
    return Promise.reject(new DocumentError('document_invalid', 'document: read-only transaction'));
  }
  override commit(): Promise<void> {
    return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
  }

  /** Read-only observe must not be able to write proposals either: the
   *  observe path hands the plain pool to this transaction, so an inherited
   *  saveProposal would issue auto-committed INSERT/UPDATE statements. */
  override saveProposal(): Promise<void> {
    return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
  }
}

/** Legacy reply validity: the callback reply must be JSON-serializable. */
function assertJsonSerializable(reply: unknown): void {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(reply);
  } catch {
    throw new DocumentError('document_invalid', 'document: invalid request');
  }
  if (serialized === undefined)
    throw new DocumentError('document_invalid', 'document: invalid request');
}

const ZERO_REVISION = (documentId: string): DocumentRevision => ({
  id: documentId,
  version: 0,
  content: Buffer.alloc(0),
  digest: '',
  format: '',
  sourceName: ''
});

export class PgDocumentStore implements DocumentStore {
  async readOperation(
    actor: DocumentActor,
    documentId: string,
    id: string
  ): Promise<DocumentOperation> {
    if (!validActor(actor) || !validId(documentId) || !validId(id))
      throw new DocumentError('document_invalid', 'document: invalid operation request');
    const row = (await operationRows(this.pool, actor, documentId, 'AND operation_id=$4', [id]))[0];
    if (!row) throw new DocumentError('document_not_found', 'document: operation not found');
    return row;
  }
  listOperations(actor: DocumentActor, documentId: string, beforeVersion?: number) {
    if (
      !validActor(actor) ||
      !validId(documentId) ||
      (beforeVersion !== undefined && (!Number.isSafeInteger(beforeVersion) || beforeVersion < 1))
    )
      throw new DocumentError('document_invalid', 'document: invalid operation request');
    return operationRows(
      this.pool,
      actor,
      documentId,
      'AND ($4::bigint IS NULL OR result_version<$4) ORDER BY result_version DESC LIMIT 50',
      [beforeVersion ?? null]
    );
  }
  async readDraftSnapshot(
    actor: DocumentActor,
    documentId: string,
    id: string
  ): Promise<DocumentDraftSnapshot> {
    if (!validActor(actor) || !validId(documentId) || !validId(id))
      throw new DocumentError('document_invalid', 'document: invalid draft snapshot request');
    return readDraftSnapshotRow(this.pool, actor, documentId, id);
  }
  constructor(private readonly pool: Pool) {}

  async resolveDocumentIdentity(
    actor: DocumentActor,
    alias: string,
    legacyDocumentId: string
  ): Promise<string> {
    if (!validActor(actor) || !alias || alias.length > 512 || !validId(legacyDocumentId))
      throw new DocumentError('document_invalid', 'document: invalid identity alias');
    const digest = createHash('sha256').update(alias, 'utf8').digest('hex');
    return this.withinTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        lockKey(actor, `identity:${digest}`)
      ]);
      const bound = await client.query<{ document_id: string }>(
        `SELECT document_id FROM document_identity_bindings
         WHERE tenant_id=$1 AND owner_user_id=$2 AND alias_digest=$3`,
        [actor.tenantId, actor.userId, digest]
      );
      if (bound.rows[0]) return bound.rows[0].document_id;
      const legacy = await client.query(
        `SELECT 1 FROM document_revisions
         WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 LIMIT 1`,
        [actor.tenantId, actor.userId, legacyDocumentId]
      );
      const id = legacy.rowCount ? legacyDocumentId : newEntityId();
      await client.query(
        `INSERT INTO document_identity_bindings(tenant_id,owner_user_id,alias_digest,document_id)
         VALUES($1,$2,$3,$4)`,
        [actor.tenantId, actor.userId, digest, id]
      );
      return id;
    });
  }

  /** Legacy CheckReady: read-only schema probe; missing migrations must fail. */
  async checkReady(): Promise<void> {
    await this.pool.query(`SELECT
      EXISTS(SELECT operation_id,base_version,base_digest,result_version,result_digest,details,created_at FROM document_operations WHERE false),
      EXISTS(SELECT snapshot_id,base_version,base_digest,draft_sequence,content,content_digest,expires_at FROM document_draft_snapshots WHERE false),
      EXISTS(SELECT tenant_id, owner_user_id, alias_digest, document_id FROM document_identity_bindings WHERE false),
      EXISTS(SELECT tenant_id, owner_user_id, document_id, version, content, content_digest, format, source_name FROM document_revisions WHERE false),
      EXISTS(SELECT tenant_id, owner_user_id, document_id, proposal_id, base_version, proposal_digest, content, metadata, status FROM document_proposals WHERE false),
      EXISTS(SELECT tenant_id, owner_user_id, document_id, request_key, request_digest, response FROM document_receipts WHERE false)`);
  }

  private async withinTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async transact(
    actor: DocumentActor,
    documentId: string,
    key: string,
    digest: string,
    fn: (tx: DocumentTransaction) => Promise<unknown>
  ): Promise<unknown> {
    if (!validActor(actor) || documentId === '')
      throw new DocumentError('document_invalid', 'document: invalid request');
    if (key === '') {
      // Legacy observe: read-only calls must not take the advisory lock or
      // hold a transaction while the kernel renders.
      const current = await readRevision(this.pool, actor, documentId, 0).catch(
        (error: unknown) => {
          if (error instanceof DocumentError && error.code === 'document_not_found') return null;
          throw error;
        }
      );
      const tx = new PgObserveTransaction(
        this.pool,
        actor,
        documentId,
        current ?? ZERO_REVISION(documentId)
      );
      const reply = await fn(tx);
      assertJsonSerializable(reply);
      return reply;
    }
    return this.withinTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [lockKey(actor, documentId)]);
      const prior = await client.query<ReceiptRow>(
        `SELECT request_digest, response FROM document_receipts
          WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3 AND request_key = $4`,
        [actor.tenantId, actor.userId, documentId, key]
      );
      const priorRow = prior.rows[0];
      if (priorRow) {
        if (priorRow.request_digest !== digest)
          throw new DocumentError(
            'document_idempotency_conflict',
            'document: idempotency key reused with different input'
          );
        return priorRow.response as unknown;
      }
      const current = await readRevision(client, actor, documentId, 0).catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
      const tx = new PgDocumentTransaction(
        client,
        actor,
        documentId,
        current ?? ZERO_REVISION(documentId)
      );
      const reply = await fn(tx);
      assertJsonSerializable(reply);
      await client.query(
        `INSERT INTO document_receipts
           (tenant_id, owner_user_id, document_id, request_key, request_digest, response)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [actor.tenantId, actor.userId, documentId, key, digest, JSON.stringify(reply)]
      );
      return reply;
    });
  }

  async readDocument(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevision> {
    if (!validActor(actor) || !validId(documentId) || version < 0)
      throw new DocumentError('document_invalid', 'document: invalid request');
    return readRevision(this.pool, actor, documentId, version);
  }

  async readProposal(
    actor: DocumentActor,
    documentId: string,
    proposalId: string
  ): Promise<DocumentProposal> {
    if (!validActor(actor) || !validId(documentId) || !validId(proposalId))
      throw new DocumentError('document_invalid', 'document: invalid request');
    return readProposalRow(this.pool, actor, documentId, proposalId);
  }

  listProposals(actor: DocumentActor, documentId: string): Promise<DocumentProposal[]> {
    if (!validActor(actor) || !validId(documentId))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    return listProposalRows(this.pool, actor, documentId);
  }

  async readReceipt(
    actor: DocumentActor,
    documentId: string,
    key: string
  ): Promise<DocumentReceipt> {
    if (!validActor(actor) || !validId(documentId) || !validId(key))
      throw new DocumentError('document_invalid', 'document: invalid request');
    const result = await this.pool.query<ReceiptRow>(
      `SELECT request_digest, response FROM document_receipts
        WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3 AND request_key = $4`,
      [actor.tenantId, actor.userId, documentId, key]
    );
    const row = result.rows[0];
    if (!row) throw new DocumentError('document_not_found', 'document: not found');
    const receipt = toReceipt(key, row);
    if (!validReceipt(receipt))
      throw new DocumentError('document_invalid', 'document: invalid request');
    return receipt;
  }

  /**
   * Legacy ReadRevisionMetadata (P14 batch 4): exact-version commit evidence
   * without content bytes. The digest must decode as a 32-byte hex sha256 and
   * the recorded row must match the requested version, else document_invalid.
   */
  async readRevisionMetadata(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevisionMetadata> {
    if (!validActor(actor) || !validId(documentId) || version < 1)
      throw new DocumentError('document_invalid', 'document: invalid request');
    const result = await this.pool.query<RevisionMetadataRow>(
      `SELECT version, content_digest, created_at
         FROM document_revisions
        WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3 AND version = $4`,
      [actor.tenantId, actor.userId, documentId, version]
    );
    const row = result.rows[0];
    if (!row) throw new DocumentError('document_not_found', 'document: not found');
    const recordedAt =
      row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at));
    if (
      !validDocumentDigest(row.content_digest) ||
      Number(row.version) !== version ||
      Number.isNaN(recordedAt.getTime())
    )
      throw new DocumentError('document_invalid', 'document: invalid request');
    return { actor, documentId, version, digest: row.content_digest, recordedAt };
  }

  async readRevisionMetadataMany(
    actor: DocumentActor,
    references: readonly { documentId: string; version: number }[]
  ): Promise<DocumentRevisionMetadata[]> {
    if (
      !validActor(actor) ||
      references.some(
        (entry) =>
          !validId(entry.documentId) || !Number.isSafeInteger(entry.version) || entry.version < 1
      )
    )
      throw new DocumentError('document_invalid', 'document: invalid request');
    const metadata: DocumentRevisionMetadata[] = [];
    for (let offset = 0; offset < references.length; offset += 256) {
      const batch = references.slice(offset, offset + 256);
      const result = await this.pool.query<RevisionMetadataRow & { ordinal: string }>(
        `SELECT requested.ordinality AS ordinal, r.version, r.content_digest, r.created_at
         FROM unnest($3::text[], $4::bigint[]) WITH ORDINALITY AS requested(document_id, version, ordinality)
         LEFT JOIN document_revisions r ON r.tenant_id=$1 AND r.owner_user_id=$2
           AND r.document_id=requested.document_id AND r.version=requested.version
         ORDER BY requested.ordinality`,
        [
          actor.tenantId,
          actor.userId,
          batch.map((entry) => entry.documentId),
          batch.map((entry) => entry.version)
        ]
      );
      if (result.rows.length !== batch.length)
        throw new DocumentError('document_invalid', 'document: invalid request');
      for (const [index, entry] of batch.entries()) {
        const row = result.rows[index]!;
        if (row.version === null)
          throw new DocumentError('document_not_found', 'document: not found');
        const recordedAt =
          row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at));
        if (
          Number(row.ordinal) !== index + 1 ||
          Number(row.version) !== entry.version ||
          !validDocumentDigest(row.content_digest) ||
          Number.isNaN(recordedAt.getTime())
        )
          throw new DocumentError('document_invalid', 'document: invalid request');
        metadata.push({
          actor: { ...actor },
          documentId: entry.documentId,
          version: entry.version,
          digest: row.content_digest,
          recordedAt: new Date(recordedAt)
        });
      }
    }
    return metadata;
  }

  async readCurrentMetadataMany(
    actor: DocumentActor,
    documentIds: readonly string[]
  ): Promise<DocumentRevisionMetadata[]> {
    if (!validActor(actor) || documentIds.some((id) => !validId(id)))
      throw new DocumentError('document_invalid', 'document: invalid request');
    const metadata: DocumentRevisionMetadata[] = [];
    for (let offset = 0; offset < documentIds.length; offset += 256) {
      const batch = documentIds.slice(offset, offset + 256);
      const result = await this.pool.query<RevisionMetadataRow & { ordinal: string }>(
        `SELECT requested.ordinality AS ordinal, r.version, r.content_digest, r.created_at
         FROM unnest($3::text[]) WITH ORDINALITY AS requested(document_id, ordinality)
         LEFT JOIN LATERAL (
           SELECT version, content_digest, created_at FROM document_revisions
           WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=requested.document_id
           ORDER BY version DESC LIMIT 1
         ) r ON true ORDER BY requested.ordinality`,
        [actor.tenantId, actor.userId, batch]
      );
      if (result.rows.length !== batch.length)
        throw new DocumentError('document_invalid', 'document: invalid request');
      for (const [index, documentId] of batch.entries()) {
        const row = result.rows[index]!;
        if (row.version === null)
          throw new DocumentError('document_not_found', 'document: not found');
        const version = Number(row.version);
        const recordedAt =
          row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at));
        if (
          Number(row.ordinal) !== index + 1 ||
          !Number.isSafeInteger(version) ||
          version < 1 ||
          !validDocumentDigest(row.content_digest) ||
          Number.isNaN(recordedAt.getTime())
        )
          throw new DocumentError('document_invalid', 'document: invalid request');
        metadata.push({
          actor: { ...actor },
          documentId,
          version,
          digest: row.content_digest,
          recordedAt: new Date(recordedAt)
        });
      }
    }
    return metadata;
  }

  /** Legacy CommitBatch: atomic CAS revision + proposal changes + receipt. */
  async commitBatch(
    actor: DocumentActor,
    documentId: string,
    request: DocumentCommitRequest
  ): Promise<DocumentCommitResult> {
    if (!validActor(actor))
      throw new DocumentError('document_invalid', 'document: invalid request');
    validateCommitRequest(documentId, request);
    return this.withinTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [lockKey(actor, documentId)]);
      const prior = await client.query<ReceiptRow>(
        `SELECT request_digest, response FROM document_receipts
          WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3 AND request_key = $4`,
        [actor.tenantId, actor.userId, documentId, request.receipt.key]
      );
      const priorRow = prior.rows[0];
      if (priorRow) {
        if (priorRow.request_digest !== request.receipt.digest)
          throw new DocumentError(
            'document_idempotency_conflict',
            'document: idempotency key reused with different input'
          );
        return { receipt: toReceipt(request.receipt.key, priorRow), replayed: true };
      }
      const current = await readRevision(client, actor, documentId, 0).catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
      const tx = new PgDocumentTransaction(
        client,
        actor,
        documentId,
        current ?? ZERO_REVISION(documentId)
      );
      if (tx.current().version !== request.expectedVersion)
        throw new DocumentError('document_version_conflict', 'document: version conflict');
      if (request.revision !== null) {
        await tx
          .commit(request.revision, {
            kind: 'host_commit',
            source: 'host',
            receiptKey: request.receipt.key
          })
          .catch((error: unknown) => {
            if (error instanceof DocumentError) throw error;
            databaseMutationError(error);
          });
      }
      for (const proposal of request.proposals) {
        try {
          if (proposal.status === 'pending') {
            if (
              request.expectedVersion === 0 ||
              (proposal.baseVersion !== request.expectedVersion &&
                (request.revision === null || proposal.baseVersion !== request.revision.version))
            )
              throw new DocumentError('document_version_conflict', 'document: version conflict');
            await client.query(
              `INSERT INTO document_proposals
                 (tenant_id, owner_user_id, document_id, proposal_id, base_version,
                  proposal_digest, content, metadata, status)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [
                actor.tenantId,
                actor.userId,
                documentId,
                proposal.id,
                proposal.baseVersion,
                proposal.digest,
                proposal.content,
                JSON.stringify(proposal.metadata),
                proposal.status
              ]
            );
          } else {
            const result = await client.query(
              `UPDATE document_proposals SET status = $9
                WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3
                  AND proposal_id = $4 AND base_version = $5 AND proposal_digest = $6
                  AND content = $7 AND metadata = $8 AND status = 'pending'`,
              [
                actor.tenantId,
                actor.userId,
                documentId,
                proposal.id,
                proposal.baseVersion,
                proposal.digest,
                proposal.content,
                JSON.stringify(proposal.metadata),
                proposal.status
              ]
            );
            if (result.rowCount !== 1)
              throw new DocumentError('document_version_conflict', 'document: version conflict');
          }
        } catch (error) {
          if (error instanceof DocumentError) throw error;
          databaseMutationError(error);
        }
      }
      try {
        await client.query(
          `INSERT INTO document_receipts
             (tenant_id, owner_user_id, document_id, request_key, request_digest, response)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            actor.tenantId,
            actor.userId,
            documentId,
            request.receipt.key,
            request.receipt.digest,
            JSON.stringify(request.receipt.response)
          ]
        );
      } catch (error) {
        databaseMutationError(error);
      }
      return { receipt: request.receipt, replayed: false };
    });
  }
}
