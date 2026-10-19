import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { DocumentState } from './state.js';
import {
  DocumentError,
  validActor,
  validDocumentDigest,
  validId,
  type DocumentActor
} from './types.js';
import { identityAliases, existingIdentity } from './identity-aliases.js';
import type { DocumentStore } from './store.js';
/** Per-document durable transaction over the shared document transition rules.
 * Memory is a disposable transaction working copy, never the authority. SQLite
 * CAS commits revisions/proposals/receipts together before returning success.
 */
export class SqliteDocumentStore implements DocumentStore {
  constructor(private readonly db: SqliteDatabase) {}
  async initialize() {
    await this.db.migrate('documents', 1, [
      {
        script: true,
        sql: `CREATE TABLE local_document_states(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,document_id TEXT NOT NULL,revision INTEGER NOT NULL,state TEXT NOT NULL CHECK(json_valid(state)),PRIMARY KEY(tenant_id,owner_user_id,document_id));
    CREATE TABLE document_identity_aliases(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,alias_digest TEXT NOT NULL,document_id TEXT NOT NULL,PRIMARY KEY(tenant_id,owner_user_id,alias_digest));`
      }
    ]);
    await this.db.migrate('document-browse', 1, [
      { sql: 'ALTER TABLE local_document_states ADD COLUMN metadata TEXT' }
    ]);
    // Rebuild only missing projections, preserving authoritative revision history.
    const rows = (
      await this.db.query(
        'SELECT tenant_id,owner_user_id,document_id,state,revision FROM local_document_states WHERE metadata IS NULL'
      )
    ).rows;
    for (const row of rows) {
      const state = new DocumentState();
      state.importState(String(row.state));
      const actor = { tenantId: String(row.tenant_id), userId: String(row.owner_user_id) };
      const metadata = await this.metadata(state, actor, String(row.document_id));
      await this.db.query(
        'UPDATE local_document_states SET metadata=? WHERE tenant_id=? AND owner_user_id=? AND document_id=? AND revision=?',
        [metadata, actor.tenantId, actor.userId, String(row.document_id), Number(row.revision)]
      );
    }
  }
  private async metadata(state: DocumentState, actor: DocumentActor, id: string) {
    try {
      const d = await state.readDocument(actor, id, 0);
      const m = await state.readRevisionMetadata(actor, id, d.version);
      return JSON.stringify({
        id,
        name: d.sourceName || id,
        format: d.format,
        sizeBytes: d.content.length,
        version: d.version,
        updatedAt: m.recordedAt.toISOString()
      });
    } catch (error) {
      if (error instanceof DocumentError && error.code === 'document_not_found') return null;
      throw error;
    }
  }
  /** Stage a new document for an atomic directory copy/create transaction. */
  async prepareCreate(
    actor: DocumentActor,
    document: import('./types.js').DocumentRevision
  ): Promise<SqliteStatement> {
    const state = new DocumentState();
    await state.commitBatch(actor, document.id, {
      expectedVersion: 0,
      revision: { ...document, version: 1 },
      proposals: [],
      receipt: {
        key: 'file-create',
        digest: document.digest,
        response: { documentId: document.id }
      }
    });
    return {
      sql: 'INSERT INTO local_document_states(tenant_id,owner_user_id,document_id,revision,state,metadata) VALUES(?,?,?,1,?,?)',
      params: [
        actor.tenantId,
        actor.userId,
        document.id,
        state.exportState(),
        await this.metadata(state, actor, document.id)
      ]
    };
  }
  async checkReady() {
    await this.db.query('SELECT document_id FROM local_document_states LIMIT 0');
  }
  private async call<T>(
    actor: DocumentActor,
    id: string,
    write: boolean,
    fn: (state: DocumentState) => Promise<T>
  ): Promise<T> {
    if (!validActor(actor) || !validId(id))
      throw new DocumentError('document_invalid', 'document: invalid request');
    const key = JSON.stringify([actor.tenantId, actor.userId, id]);
    return this.db.coordinate(`document:${key}`, async () => {
      const params = [actor.tenantId, actor.userId, id];
      const row = (
        await this.db.query(
          'SELECT state,revision FROM local_document_states WHERE tenant_id=? AND owner_user_id=? AND document_id=?',
          params
        )
      ).rows[0];
      const state = new DocumentState();
      if (row) state.importState(String(row.state));
      const result = await fn(state);
      if (write) {
        const next = state.exportState();
        if (next !== row?.state) {
          const metadata = await this.metadata(state, actor, id);
          await this.db.transaction([
            row
              ? {
                  sql: 'UPDATE local_document_states SET state=?,metadata=?,revision=revision+1 WHERE tenant_id=? AND owner_user_id=? AND document_id=? AND revision=? RETURNING revision',
                  params: [next, metadata, ...params, Number(row.revision)],
                  expectRows: 1
                }
              : {
                  sql: 'INSERT INTO local_document_states(tenant_id,owner_user_id,document_id,revision,state,metadata) VALUES(?,?,?,1,?,?) RETURNING revision',
                  params: [...params, next, metadata],
                  expectRows: 1
                }
          ]);
        }
      }

      return result;
    });
  }
  async resolveIdentity(...args: Parameters<DocumentStore['resolveIdentity']>) {
    const [actor, digest, legacy, aliases = []] = args;
    if (!validActor(actor) || !validDocumentDigest(digest) || !validId(legacy))
      throw new DocumentError('document_invalid', 'document: invalid identity binding');
    return this.db.coordinate(`document-identities:${actor.tenantId}:${actor.userId}`, async () => {
      const entries = identityAliases({ aliasDigest: digest, legacyDocumentId: legacy }, aliases);
      const known: string[] = [];
      for (const entry of entries) {
        const row = (
          await this.db.query(
            'SELECT document_id FROM document_identity_aliases WHERE tenant_id=? AND owner_user_id=? AND alias_digest=?',
            [actor.tenantId, actor.userId, entry.aliasDigest]
          )
        ).rows[0];
        if (row) known.push(String(row.document_id));
        try {
          await this.readDocument(actor, entry.legacyDocumentId, 0);
          known.push(entry.legacyDocumentId);
        } catch (error) {
          if (!(error instanceof DocumentError) || error.code !== 'document_not_found') throw error;
        }
      }
      const id = existingIdentity(known) ?? newEntityId();
      await this.db.transaction(
        entries.map((entry) => ({
          sql: 'INSERT INTO document_identity_aliases VALUES(?,?,?,?) ON CONFLICT(tenant_id,owner_user_id,alias_digest) DO NOTHING',
          params: [actor.tenantId, actor.userId, entry.aliasDigest, id]
        }))
      );
      return id;
    });
  }
  transact(...a: Parameters<DocumentStore['transact']>) {
    return this.call(a[0], a[1], a[2] !== '', (s) => s.transact(...a));
  }
  readDocument(...a: Parameters<DocumentStore['readDocument']>) {
    return this.call(a[0], a[1], false, (s) => s.readDocument(...a));
  }
  readProposal(...a: Parameters<DocumentStore['readProposal']>) {
    return this.call(a[0], a[1], false, (s) => s.readProposal(...a));
  }
  listProposals(...a: Parameters<DocumentStore['listProposals']>) {
    return this.call(a[0], a[1], false, (s) => s.listProposals(...a));
  }
  readReceipt(...a: Parameters<DocumentStore['readReceipt']>) {
    return this.call(a[0], a[1], false, (s) => s.readReceipt(...a));
  }
  readRevisionMetadata(...a: Parameters<DocumentStore['readRevisionMetadata']>) {
    return this.call(a[0], a[1], false, (s) => s.readRevisionMetadata(...a));
  }
  readRevisionMetadataMany(
    actor: DocumentActor,
    refs: readonly { documentId: string; version: number }[]
  ) {
    return Promise.all(refs.map((r) => this.readRevisionMetadata(actor, r.documentId, r.version)));
  }
  async readCurrentMetadataMany(actor: DocumentActor, ids: readonly string[]) {
    return Promise.all(
      ids.map(async (id) => {
        const d = await this.readDocument(actor, id, 0);
        return this.readRevisionMetadata(actor, id, d.version);
      })
    );
  }
  commitBatch(...a: Parameters<DocumentStore['commitBatch']>) {
    return this.call(a[0], a[1], true, (s) => s.commitBatch(...a));
  }
}
