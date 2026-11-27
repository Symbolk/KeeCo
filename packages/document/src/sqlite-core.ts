import { DocumentContentStore } from './content-core.js';
import { documentHandoffState } from './handoff.js';
import type {
  SqliteDriverPort as SqliteDatabase,
  SqliteDriverStatement as SqliteStatement
} from '@keeco/storage/driver';
import { newEntityId } from '@keeco/ids';
import { DocumentState } from './state.js';
import {
  DocumentError,
  validActor,
  validDocumentDigest,
  validId,
  documentDigest,
  type DocumentActor
} from './types.js';
import { identityAliases, existingIdentity } from './identity-aliases.js';
import type { DocumentStore, DocumentAuthorityHandoffPort } from './store.js';
/** Per-document durable transaction over the shared document transition rules.
 * Memory is a disposable transaction working copy, never the authority. SQLite
 * CAS commits revisions/proposals/receipts together before returning success.
 */
export class SqliteDocumentStore implements DocumentStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly contentStore: DocumentContentStore
  ) {}
  private authorityAccess:
    ((actor: DocumentActor, id: string, write: boolean) => Promise<void>) | undefined;
  readonly authorityHandoff: DocumentAuthorityHandoffPort = {
    bindAccess: (check) => {
      if (this.authorityAccess) throw new Error('document_authority_already_bound');
      this.authorityAccess = check;
    },
    coordinate: (actor, id, work) =>
      this.db.coordinate(`document:${JSON.stringify([actor.tenantId, actor.userId, id])}`, work),
    snapshot: (actor, id) =>
      this.call(actor, id, false, async (state) => state.exportHandoff(actor, id)),
    assertVacant: async (actor, id) => {
      const row = (
        await this.db.query(
          'SELECT document_id FROM local_document_states WHERE tenant_id=? AND owner_user_id=? AND document_id=?',
          [actor.tenantId, actor.userId, id]
        )
      ).rows[0];
      if (row)
        throw new DocumentError(
          'document_identity_conflict',
          'document: target already owns this identity'
        );
    },
    stage: async (actor, id, transferId, snapshot) => {
      const staged = new DocumentState(this.contentStore);
      staged.importState(documentHandoffState(actor, id, snapshot));
      const state = await staged.exportIndex();
      const digest = documentDigest(new TextEncoder().encode(snapshot));
      await this.db.transaction([
        {
          sql: `INSERT INTO local_document_handoff_staging(transfer_id,tenant_id,owner_user_id,document_id,digest,state)
          VALUES(?,?,?,?,?,?) ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
          WHERE tenant_id=excluded.tenant_id AND owner_user_id=excluded.owner_user_id AND document_id=excluded.document_id AND digest=excluded.digest RETURNING transfer_id`,
          params: [transferId, actor.tenantId, actor.userId, id, digest, state],
          expectRows: 1
        }
      ]);
      return digest;
    },
    activation: async (actor, id, transferId, digest) => {
      const row = (
        await this.db.query(
          `SELECT state FROM local_document_handoff_staging WHERE transfer_id=? AND tenant_id=? AND owner_user_id=? AND document_id=? AND digest=?`,
          [transferId, actor.tenantId, actor.userId, id, digest]
        )
      ).rows[0];
      if (!row)
        throw new DocumentError('document_not_found', 'document: handoff staging unavailable');
      const state = new DocumentState(this.contentStore);
      state.importState(String(row.state));
      const metadata = await this.metadata(state, actor, id);
      return [
        {
          sql: 'INSERT INTO local_document_states(tenant_id,owner_user_id,document_id,revision,state,metadata) VALUES(?,?,?,1,?,?) RETURNING document_id',
          params: [actor.tenantId, actor.userId, id, String(row.state), metadata],
          expectRows: 1
        },
        {
          sql: 'DELETE FROM local_document_handoff_staging WHERE transfer_id=?',
          params: [transferId]
        }
      ];
    },
    discard: async (actor, transferId) => {
      await this.db.query(
        'DELETE FROM local_document_handoff_staging WHERE transfer_id=? AND tenant_id=? AND owner_user_id=?',
        [transferId, actor.tenantId, actor.userId]
      );
    }
  };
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
    await this.db.migrate('document-sync-projection', 1, [
      { sql: 'UPDATE local_document_states SET metadata=NULL' },
      {
        sql: `CREATE VIEW document_sync_heads AS SELECT tenant_id,owner_user_id,document_id,
        CAST(json_extract(metadata,'$.version') AS INTEGER) AS version,
        json_extract(metadata,'$.digest') AS content_digest,
        json_extract(metadata,'$.format') AS format,
        json_extract(metadata,'$.name') AS source_name,
        CAST(json_extract(metadata,'$.updatedAtMs') AS INTEGER) AS created_at
        FROM local_document_states WHERE metadata IS NOT NULL`
      }
    ]);
    await this.db.migrate('document-authority-staging', 1, [
      {
        sql: `CREATE TABLE local_document_handoff_staging(
      transfer_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_user_id TEXT NOT NULL,
      document_id TEXT NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL CHECK(json_valid(state)))`
      }
    ]);
    // Page identities, not complete states: legacy inline histories can exceed
    // the worker's combined byte limit even when every document is readable.
    // Advance by the immutable composite key so rows without a revision (and
    // therefore without a projection) cannot stall recovery or shift an OFFSET.
    let after: [string, string, string] | undefined;
    while (true) {
      const keys = (
        await this.db.query(
          `SELECT tenant_id,owner_user_id,document_id FROM local_document_states
          WHERE metadata IS NULL${after ? ' AND (tenant_id,owner_user_id,document_id)>(?,?,?)' : ''}
          ORDER BY tenant_id,owner_user_id,document_id LIMIT 128`,
          after ?? []
        )
      ).rows;
      const last = keys.at(-1);
      if (!last) break;
      after = [String(last.tenant_id), String(last.owner_user_id), String(last.document_id)];
      const updates: SqliteStatement[] = [];
      for (const key of keys) {
        const params = [String(key.tenant_id), String(key.owner_user_id), String(key.document_id)];
        const row = (
          await this.db.query(
            'SELECT state,revision FROM local_document_states WHERE tenant_id=? AND owner_user_id=? AND document_id=? AND metadata IS NULL',
            params
          )
        ).rows[0];
        if (!row) continue;
        const state = new DocumentState(this.contentStore);
        state.importState(String(row.state));
        const actor = { tenantId: params[0]!, userId: params[1]! };
        const metadata = await this.metadata(state, actor, params[2]!);
        if (metadata === null) continue;
        updates.push({
          sql: 'UPDATE local_document_states SET metadata=? WHERE tenant_id=? AND owner_user_id=? AND document_id=? AND revision=? AND metadata IS NULL',
          params: [metadata, ...params, Number(row.revision)]
        });
      }
      // Only small projections cross this bounded transaction, not the states.
      if (updates.length) await this.db.transaction(updates);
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
        updatedAt: m.recordedAt.toISOString(),
        updatedAtMs: m.recordedAt.getTime(),
        digest: d.digest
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
    const state = new DocumentState(this.contentStore);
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
        await state.exportIndex(),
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
    fn: (state: DocumentState) => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    if (!validActor(actor) || !validId(id))
      throw new DocumentError('document_invalid', 'document: invalid request');
    const key = JSON.stringify([actor.tenantId, actor.userId, id]);
    return this.db.coordinate(`document:${key}`, async () => {
      await this.authorityAccess?.(actor, id, write);
      const params = [actor.tenantId, actor.userId, id];
      const row = (
        await this.db.query(
          'SELECT state,revision FROM local_document_states WHERE tenant_id=? AND owner_user_id=? AND document_id=?',
          params
        )
      ).rows[0];
      const state = new DocumentState(this.contentStore);
      if (row) state.importState(String(row.state));
      signal?.throwIfAborted();
      const result = await fn(state);
      signal?.throwIfAborted();
      if (write) {
        const next = await state.exportIndex();
        if (next !== row?.state) {
          const metadata = await this.metadata(state, actor, id);
          signal?.throwIfAborted();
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
    return this.call(a[0], a[1], a[2] !== '', (s) => s.transact(...a), a[5]);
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
