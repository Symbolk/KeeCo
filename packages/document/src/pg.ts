import type { DocumentContentStore, DocumentContentReference } from './content-store.js';
import { pgExecutor, pgTransaction } from '@keeco/storage';
import { createPgDocumentHandoff } from './handoff-pg.js';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import {
  DocumentError,
  validActor,
  validDocumentDigest,
  validDocumentRevision,
  validId,
  validReceipt,
  validateCommitRequest,
  type DocumentActor,
  type DocumentCommitRequest,
  type DocumentCommitResult,
  type DocumentFormat,
  type DocumentProposal,
  type DocumentReceipt,
  type DocumentRevision,
  type DocumentRevisionMetadata,
  type ProposalStatus
} from './types.js';
import type { DocumentStore, DocumentTransaction, DocumentIdentityAlias } from './store.js';
import { identityAliases, existingIdentity } from './identity-aliases.js';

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
  content_ref: DocumentContentReference | null;
  content_digest: string;
  format: string;
  source_name: string;
}

interface ProposalRow extends QueryResultRow {
  proposal_id: string;
  base_version: string;
  proposal_digest: string;
  content: Buffer;
  content_ref: DocumentContentReference | null;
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
function lockKey(actor: DocumentActor, documentId: string): bigint {
  const sum = createHash('sha256')
    .update(`${actor.tenantId} ${actor.userId} ${documentId}`, 'utf8')
    .digest();
  return sum.readBigInt64BE(0);
}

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

function requireContent(store: DocumentContentStore | undefined): DocumentContentStore {
  if (!store)
    throw new DocumentError('document_invalid', 'document: file storage is not configured');
  return store;
}
async function contentBytes(
  store: DocumentContentStore | undefined,
  actor: DocumentActor,
  id: string,
  row: { content: Buffer; content_ref: DocumentContentReference | null }
): Promise<Buffer> {
  return row.content_ref
    ? Buffer.from(await requireContent(store).get(actor, id, row.content_ref))
    : row.content;
}

async function readRevision(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  version: number,
  contentStore?: DocumentContentStore
): Promise<DocumentRevision> {
  const result = await q.query<RevisionRow>(
    `SELECT version, content, content_ref, content_digest, format, source_name
       FROM document_revisions
      WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3
        AND ($4::bigint = 0 OR version = $4)
      ORDER BY version DESC LIMIT 1`,
    [actor.tenantId, actor.userId, documentId, version]
  );
  const row = result.rows[0];
  if (!row) throw new DocumentError('document_not_found', 'document: not found');
  const document = toRevision(documentId, {
    ...row,
    content: await contentBytes(contentStore, actor, documentId, row)
  });
  if (!validDocumentRevision(document))
    throw new DocumentError('document_invalid', 'document: invalid request');
  return document;
}

async function readProposalRow(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  proposalId: string,
  contentStore?: DocumentContentStore
): Promise<DocumentProposal> {
  const result = await q.query<ProposalRow>(
    `SELECT proposal_id, base_version, proposal_digest, content, content_ref, metadata, status
       FROM document_proposals
      WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3 AND proposal_id = $4`,
    [actor.tenantId, actor.userId, documentId, proposalId]
  );
  const row = result.rows[0];
  if (!row) throw new DocumentError('document_not_found', 'document: not found');
  return toProposal({ ...row, content: await contentBytes(contentStore, actor, documentId, row) });
}

async function listProposalRows(
  q: Querier,
  actor: DocumentActor,
  documentId: string,
  contentStore?: DocumentContentStore
): Promise<DocumentProposal[]> {
  const result = await q.query<ProposalRow>(
    `SELECT proposal_id, base_version, proposal_digest, content, content_ref, metadata, status
       FROM document_proposals
      WHERE tenant_id = $1 AND owner_user_id = $2 AND document_id = $3
      ORDER BY (status = 'pending') DESC, base_version DESC, proposal_id
      LIMIT 50`,
    [actor.tenantId, actor.userId, documentId]
  );
  return Promise.all(
    result.rows.map(async (row) =>
      toProposal({ ...row, content: await contentBytes(contentStore, actor, documentId, row) })
    )
  );
}

class PgDocumentTransaction implements DocumentTransaction {
  constructor(
    protected readonly q: Querier,
    protected readonly actor: DocumentActor,
    protected readonly documentId: string,
    protected currentRevision: DocumentRevision,
    protected readonly contentStore?: DocumentContentStore
  ) {}

  current(): DocumentRevision {
    return this.currentRevision;
  }

  revision(version: number): Promise<DocumentRevision> {
    return readRevision(this.q, this.actor, this.documentId, version, this.contentStore);
  }

  async commit(document: DocumentRevision): Promise<void> {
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
    await this.q.query(
      `INSERT INTO document_revisions
         (tenant_id, owner_user_id, document_id, version, content_ref, content_digest, format, source_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        this.actor.tenantId,
        this.actor.userId,
        next.id,
        next.version,
        JSON.stringify(
          await requireContent(this.contentStore).put(this.actor, this.documentId, next.content)
        ),
        next.digest,
        next.format,
        next.sourceName
      ]
    );
    this.currentRevision = next;
  }

  proposal(id: string): Promise<DocumentProposal> {
    return readProposalRow(this.q, this.actor, this.documentId, id, this.contentStore);
  }

  proposals(): Promise<DocumentProposal[]> {
    return listProposalRows(this.q, this.actor, this.documentId, this.contentStore);
  }

  async saveProposal(proposal: DocumentProposal): Promise<void> {
    if (proposal.status === 'pending') {
      await this.q.query(
        `INSERT INTO document_proposals
           (tenant_id, owner_user_id, document_id, proposal_id, base_version,
            proposal_digest, content_ref, metadata, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          this.actor.tenantId,
          this.actor.userId,
          this.documentId,
          proposal.id,
          proposal.baseVersion,
          proposal.digest,
          JSON.stringify(
            await requireContent(this.contentStore).put(
              this.actor,
              this.documentId,
              proposal.content
            )
          ),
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
  constructor(
    private readonly pool: Pool,
    private readonly contentStore?: DocumentContentStore
  ) {}
  private authorityAccess:
    ((actor: DocumentActor, id: string, write: boolean) => Promise<void>) | undefined;
  readonly authorityHandoff = createPgDocumentHandoff({
    executor: () => pgExecutor(this.pool),
    contentStore: () => requireContent(this.contentStore),
    coordinate: (actor, id, work) =>
      this.withinTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [lockKey(actor, id)]);
        return work();
      }),
    bindAccess: (check) => {
      if (this.authorityAccess) throw new Error('document_authority_already_bound');
      this.authorityAccess = check;
    },
    checkAccess: (actor, id, write) => this.authorityAccess?.(actor, id, write) ?? Promise.resolve()
  });

  /** Copy, verify, then atomically replace legacy bytea with references. Safe to resume. */
  async migrateInlineContent(actor: DocumentActor, documentId: string): Promise<void> {
    if (!validActor(actor) || !validId(documentId))
      throw new DocumentError('document_invalid', 'document: invalid request');
    await this.withinTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [lockKey(actor, documentId)]);
      await this.authorityAccess?.(actor, documentId, true);
      await this.externalizeLegacy(client, actor, documentId);
    });
  }
  private async externalizeLegacy(
    client: Querier,
    actor: DocumentActor,
    id: string
  ): Promise<void> {
    for (const [table, identity] of [
      ['document_revisions', 'version'],
      ['document_proposals', 'proposal_id']
    ] as const) {
      const parameters = [actor.tenantId, actor.userId, id];
      const rows = await client.query(
        `SELECT ${identity} FROM ${table} WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND content IS NOT NULL`,
        parameters
      );
      for (const row of rows.rows) {
        const selected = await client.query(
          `SELECT content FROM ${table} WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND ${identity}=$4 AND content IS NOT NULL`,
          [...parameters, row[identity]]
        );
        if (!selected.rows[0]) continue;
        const ref = await requireContent(this.contentStore).put(
          actor,
          id,
          selected.rows[0].content as Buffer
        );
        await client.query(
          `UPDATE ${table} SET content=NULL,content_ref=$5 WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND ${identity}=$4 AND content IS NOT NULL`,
          [...parameters, row[identity], JSON.stringify(ref)]
        );
      }
    }
  }

  /** Legacy CheckReady: read-only schema probe; missing migrations must fail. */
  async checkReady(): Promise<void> {
    await pgExecutor(this.pool).query(`SELECT
      EXISTS(SELECT tenant_id, owner_user_id, document_id, version, content, content_ref, content_digest, format, source_name FROM document_revisions WHERE false),
      EXISTS(SELECT tenant_id, owner_user_id, document_id, proposal_id, base_version, proposal_digest, content, content_ref, metadata, status FROM document_proposals WHERE false),
      EXISTS(SELECT tenant_id, owner_user_id, document_id, request_key, request_digest, response FROM document_receipts WHERE false)`);
    await pgExecutor(this.pool).query(
      'SELECT tenant_id, owner_user_id, alias_digest, document_id FROM document_identity_bindings WHERE false'
    );
  }

  async resolveIdentity(
    actor: DocumentActor,
    aliasDigest: string,
    legacyDocumentId: string,
    aliases: readonly DocumentIdentityAlias[] = []
  ): Promise<string> {
    if (!validActor(actor) || !validDocumentDigest(aliasDigest) || !validId(legacyDocumentId))
      throw new DocumentError('document_invalid', 'document: invalid identity binding');
    actor = { ...actor };
    const entries = identityAliases({ aliasDigest, legacyDocumentId }, aliases);
    return this.withinTransaction(async (client) => {
      for (const entry of entries)
        await client.query('SELECT pg_advisory_xact_lock($1)', [
          lockKey(actor, `document-identity:${entry.aliasDigest}`)
        ]);
      const parameters = [actor.tenantId, actor.userId, entries.map((entry) => entry.aliasDigest)];
      const existing = await client.query<{ document_id: string }>(
        'SELECT document_id FROM document_identity_bindings WHERE tenant_id=$1 AND owner_user_id=$2 AND alias_digest=ANY($3::text[])',
        parameters
      );
      const historical = await client.query<{ document_id: string }>(
        'SELECT DISTINCT document_id FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=ANY($3::text[])',
        [actor.tenantId, actor.userId, entries.map((entry) => entry.legacyDocumentId)]
      );
      const id =
        existingIdentity([...existing.rows, ...historical.rows].map((row) => row.document_id)) ??
        newEntityId();
      for (const entry of entries)
        await client.query(
          'INSERT INTO document_identity_bindings (tenant_id,owner_user_id,alias_digest,document_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [actor.tenantId, actor.userId, entry.aliasDigest, id]
        );
      return id;
    });
  }

  private async withinTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return pgTransaction(this.pool, fn);
  }

  async transact(
    actor: DocumentActor,
    documentId: string,
    key: string,
    digest: string,
    fn: (tx: DocumentTransaction) => Promise<unknown>,
    signal?: AbortSignal
  ): Promise<unknown> {
    if (!validActor(actor) || documentId === '')
      throw new DocumentError('document_invalid', 'document: invalid request');
    if (key === '') {
      await this.authorityAccess?.(actor, documentId, false);
      // Legacy observe: read-only calls must not take the advisory lock or
      // hold a transaction while the kernel renders.
      const current = await readRevision(
        pgExecutor(this.pool),
        actor,
        documentId,
        0,
        this.contentStore
      ).catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
      const tx = new PgObserveTransaction(
        this.pool,
        actor,
        documentId,
        current ?? ZERO_REVISION(documentId),
        this.contentStore
      );
      signal?.throwIfAborted();
      const reply = await fn(tx);
      signal?.throwIfAborted();
      assertJsonSerializable(reply);
      return reply;
    }
    return this.withinTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [lockKey(actor, documentId)]);
      await this.authorityAccess?.(actor, documentId, true);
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
      const current = await readRevision(client, actor, documentId, 0, this.contentStore).catch(
        (error: unknown) => {
          if (error instanceof DocumentError && error.code === 'document_not_found') return null;
          throw error;
        }
      );
      const tx = new PgDocumentTransaction(
        client,
        actor,
        documentId,
        current ?? ZERO_REVISION(documentId),
        this.contentStore
      );
      signal?.throwIfAborted();
      const reply = await fn(tx);
      signal?.throwIfAborted();
      assertJsonSerializable(reply);
      await this.externalizeLegacy(client, actor, documentId);
      await client.query(
        `INSERT INTO document_receipts
           (tenant_id, owner_user_id, document_id, request_key, request_digest, response)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [actor.tenantId, actor.userId, documentId, key, digest, JSON.stringify(reply)]
      );
      signal?.throwIfAborted();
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
    await this.authorityAccess?.(actor, documentId, false);
    return readRevision(pgExecutor(this.pool), actor, documentId, version, this.contentStore);
  }

  async readProposal(
    actor: DocumentActor,
    documentId: string,
    proposalId: string
  ): Promise<DocumentProposal> {
    if (!validActor(actor) || !validId(documentId) || !validId(proposalId))
      throw new DocumentError('document_invalid', 'document: invalid request');
    await this.authorityAccess?.(actor, documentId, false);
    return readProposalRow(pgExecutor(this.pool), actor, documentId, proposalId, this.contentStore);
  }

  async listProposals(actor: DocumentActor, documentId: string): Promise<DocumentProposal[]> {
    if (!validActor(actor) || !validId(documentId))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    await this.authorityAccess?.(actor, documentId, false);
    return listProposalRows(pgExecutor(this.pool), actor, documentId, this.contentStore);
  }

  async readReceipt(
    actor: DocumentActor,
    documentId: string,
    key: string
  ): Promise<DocumentReceipt> {
    if (!validActor(actor) || !validId(documentId) || !validId(key))
      throw new DocumentError('document_invalid', 'document: invalid request');
    await this.authorityAccess?.(actor, documentId, false);
    const result = await pgExecutor(this.pool).query<ReceiptRow>(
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
    await this.authorityAccess?.(actor, documentId, false);
    const result = await pgExecutor(this.pool).query<RevisionMetadataRow>(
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
    for (const id of new Set(references.map((r) => r.documentId)))
      await this.authorityAccess?.(actor, id, false);
    const metadata: DocumentRevisionMetadata[] = [];
    for (let offset = 0; offset < references.length; offset += 256) {
      const batch = references.slice(offset, offset + 256);
      const result = await pgExecutor(this.pool).query<RevisionMetadataRow & { ordinal: string }>(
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
    for (const id of new Set(documentIds)) await this.authorityAccess?.(actor, id, false);
    const metadata: DocumentRevisionMetadata[] = [];
    for (let offset = 0; offset < documentIds.length; offset += 256) {
      const batch = documentIds.slice(offset, offset + 256);
      const result = await pgExecutor(this.pool).query<RevisionMetadataRow & { ordinal: string }>(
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
      await this.authorityAccess?.(actor, documentId, true);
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
      const current = await readRevision(client, actor, documentId, 0, this.contentStore).catch(
        (error: unknown) => {
          if (error instanceof DocumentError && error.code === 'document_not_found') return null;
          throw error;
        }
      );
      const tx = new PgDocumentTransaction(
        client,
        actor,
        documentId,
        current ?? ZERO_REVISION(documentId),
        this.contentStore
      );
      if (tx.current().version !== request.expectedVersion)
        throw new DocumentError('document_version_conflict', 'document: version conflict');
      if (request.revision !== null) {
        await tx.commit(request.revision).catch((error: unknown) => {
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
            await tx.saveProposal(proposal);
          } else {
            const existing = await tx.proposal(proposal.id);
            if (
              existing.status !== 'pending' ||
              existing.baseVersion !== proposal.baseVersion ||
              existing.digest !== proposal.digest ||
              !Buffer.from(existing.content).equals(proposal.content)
            )
              throw new DocumentError('document_version_conflict', 'document: version conflict');
            // PostgreSQL JSONB equality is independent of object-key order.
            const updated = await client.query(
              `UPDATE document_proposals SET status=$5
               WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND proposal_id=$4
                 AND status='pending' AND metadata=$6::jsonb AND base_version=$7 AND proposal_digest=$8`,
              [
                actor.tenantId,
                actor.userId,
                documentId,
                proposal.id,
                proposal.status,
                JSON.stringify(proposal.metadata),
                proposal.baseVersion,
                proposal.digest
              ]
            );
            if (updated.rowCount !== 1)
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
      await this.externalizeLegacy(client, actor, documentId);
      return { receipt: request.receipt, replayed: false };
    });
  }
}
