import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import type { SqliteDatabase } from '@keeco/storage';
import { createHash } from 'node:crypto';
import { newEntityId, isEntityId } from '@keeco/ids';
import type { BusinessWorkflowView } from '@keeco/contracts';
import type { BusinessContract, BusinessAssertion } from '@keeco/browser-use';

export interface BusinessOwner {
  ownerId: string;
  sessionId: string;
}
export interface BusinessWorkflow extends BusinessWorkflowView {
  ownerId: string;
  creationKey: string;
  creationDigest?: string;
  compiled: {
    revision: number;
    contract: BusinessContract;
    criteria: { title: string; assertion: BusinessAssertion }[];
  }[];
  invocations: Record<string, string>;
}
export function businessWorkflowView(value: BusinessWorkflow): BusinessWorkflowView {
  const {
    ownerId: _account,
    compiled: _compiled,
    creationKey: _key,
    creationDigest: _creationDigest,
    invocations: _invocations,
    ...view
  } = value;
  return view;
}

/** Domain artifacts and progress only. Run/Call authority and browser receipts remain in their existing ledgers. */
export class BusinessWorkflowStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly isolatedOwnerId?: string
  ) {}
  private assertOwner(ownerId: string) {
    if (!isEntityId(ownerId) || (this.isolatedOwnerId && ownerId !== this.isolatedOwnerId))
      throw new Error('business_workflow_unavailable');
  }
  async initialize() {
    // Authoring uses a disposable database bound to the already authenticated
    // host owner. It creates no identity, credentials or account in that database.
    if (this.isolatedOwnerId) {
      this.assertOwner(this.isolatedOwnerId);
      if (
        (
          await this.db.query(
            "SELECT 1 FROM keeco_schema_versions WHERE domain='business-web-workflows'"
          )
        ).rows.length
      )
        throw new Error('business_isolation_database_not_empty');
      await this.db.migrate('business-web-workflows-isolated', 1, [
        {
          sql: `CREATE TABLE business_web_workflows (
          id TEXT PRIMARY KEY, owner_id TEXT NOT NULL CHECK(owner_id='${this.isolatedOwnerId}'), session_id TEXT NOT NULL,
          creation_key TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL,
          UNIQUE(owner_id,session_id,creation_key))`
        }
      ]);
      return;
    }
    await this.db.migrate('business-web-workflows', 1, [
      {
        sql: `CREATE TABLE business_web_workflows (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, session_id TEXT NOT NULL,
      creation_key TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL,
      UNIQUE(account_id,session_id,creation_key))`
      }
    ]);
    await migrateLocalOwnerTables(this.db, 'business_workflows', [
      { table: 'business_web_workflows', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
    await this.db.migrate('business-workflow-owner-body', 1, [
      {
        sql: `UPDATE business_web_workflows SET body=json_set(json_remove(body,'$.accountId'),'$.ownerId',owner_id)`
      }
    ]);
  }
  async create(
    owner: BusinessOwner,
    key: string,
    input: Pick<BusinessWorkflow, 'name' | 'goal' | 'entryUrl'>
  ) {
    this.assertOwner(owner.ownerId);
    const creationDigest = createHash('sha256')
      .update(JSON.stringify({ name: input.name, goal: input.goal, entryUrl: input.entryUrl }))
      .digest('hex');
    return this.db.coordinate(`business-create:${owner.ownerId}:${owner.sessionId}`, async () => {
      const existing = (
        await this.db.query(
          'SELECT body FROM business_web_workflows WHERE owner_id=? AND session_id=? AND creation_key=?',
          [owner.ownerId, owner.sessionId, key]
        )
      ).rows[0];
      if (existing) {
        const row = JSON.parse(String(existing.body)) as BusinessWorkflow;
        if (
          row.creationDigest
            ? row.creationDigest !== creationDigest
            : row.entryUrl !== input.entryUrl || row.name !== input.name || row.goal !== input.goal
        )
          throw new Error('business_creation_key_conflict');
        return row;
      }
      const row: BusinessWorkflow = {
        name: input.name,
        goal: input.goal,
        entryUrl: input.entryUrl,
        creationDigest,
        ...owner,
        creationKey: key,
        id: newEntityId(),
        version: 1,
        analyses: [],
        revisions: [],
        executions: [],
        compiled: [],
        invocations: {}
      };
      await this.db.query('INSERT INTO business_web_workflows VALUES(?,?,?,?,?,?)', [
        row.id,
        owner.ownerId,
        owner.sessionId,
        key,
        row.version,
        JSON.stringify(row)
      ]);
      return row;
    });
  }
  async read(owner: BusinessOwner, id: string): Promise<BusinessWorkflow> {
    this.assertOwner(owner.ownerId);
    const row = (
      await this.db.query(
        'SELECT body FROM business_web_workflows WHERE id=? AND owner_id=? AND session_id=?',
        [id, owner.ownerId, owner.sessionId]
      )
    ).rows[0];
    if (!row) throw new Error('business_workflow_unavailable');
    return JSON.parse(String(row.body)) as BusinessWorkflow;
  }
  async list(owner: BusinessOwner) {
    this.assertOwner(owner.ownerId);
    const rows = await this.db.query(
      'SELECT body FROM business_web_workflows WHERE owner_id=? AND session_id=? ORDER BY id DESC LIMIT 50',
      [owner.ownerId, owner.sessionId]
    );
    return rows.rows.map((row) =>
      businessWorkflowView(JSON.parse(String(row.body)) as BusinessWorkflow)
    );
  }
  async find(ownerId: string, id: string) {
    this.assertOwner(ownerId);
    const row = (
      await this.db.query('SELECT body FROM business_web_workflows WHERE id=? AND owner_id=?', [
        id,
        ownerId
      ])
    ).rows[0];
    if (!row) throw new Error('business_workflow_unavailable');
    return JSON.parse(String(row.body)) as BusinessWorkflow;
  }
  async update(owner: BusinessOwner, id: string, change: (row: BusinessWorkflow) => void) {
    this.assertOwner(owner.ownerId);
    return this.db.coordinate(`business-workflow:${id}`, async () => {
      const row = await this.read(owner, id);
      const version = row.version;
      change(row);
      row.version++;
      await this.db.transaction([
        {
          sql: 'UPDATE business_web_workflows SET version=?,body=? WHERE id=? AND version=? RETURNING id',
          params: [row.version, JSON.stringify(row), id, version],
          expectRows: 1
        }
      ]);
      return row;
    });
  }
  /** Called before local tool admission, when old browser instances have been fenced. */
  async recover() {
    const rows = (await this.db.query('SELECT body FROM business_web_workflows')).rows;
    for (const item of rows) {
      const row = JSON.parse(String(item.body)) as BusinessWorkflow;
      if (!row.executions.some((execution) => execution.status === 'running')) continue;
      await this.update(row, row.id, (value) => {
        for (const execution of value.executions)
          if (execution.status === 'running') execution.status = 'unknown';
      });
    }
  }
}
