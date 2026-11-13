import { z } from 'zod';
import type { Pool } from 'pg';
import {
  applicationMcpApprovalViewSchema,
  appEntityIdSchema,
  appKeySchema,
  appOwnerSchema,
  type AppOwner
} from '@keeco/contracts';
import { SqliteOwnerError, type SqliteDatabase } from '@keeco/storage';
import { applyDomainMigrations } from '@keeco/storage/driver';
import { McpBoundaryError } from './types.js';

export {
  applicationMcpTransportSchema,
  applicationMcpConfigurationSchema,
  applicationMcpApprovalViewSchema,
  applicationMcpEndpointSchema,
  applicationMcpInspectionSchema,
  applicationMcpOptionsSchema
} from '@keeco/contracts';
export type { ApplicationMcpConfiguration, ApplicationMcpApprovalView } from '@keeco/contracts';
export const applicationMcpApprovalSchema = applicationMcpApprovalViewSchema.extend({
  sealedCredentials: z.string().min(1)
});
export type ApplicationMcpApproval = z.infer<typeof applicationMcpApprovalSchema>;
export interface ApplicationMcpApprovals {
  get(owner: AppOwner, id: string): Promise<ApplicationMcpApproval | null>;
  find(
    owner: AppOwner,
    installationId: string,
    componentKey: string
  ): Promise<ApplicationMcpApproval | null>;
  save(record: ApplicationMcpApproval, expectedRevision: number | null): Promise<void>;
}
export const applicationMcpApprovalTable = `CREATE TABLE mcp_application_approvals (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  installation_id TEXT NOT NULL, component_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), record_json TEXT NOT NULL,
  UNIQUE(owner_kind,owner_id,installation_id,component_key)
)`;
const parse = (row: Record<string, unknown> | undefined) =>
  row ? applicationMcpApprovalSchema.parse(JSON.parse(String(row['record_json']))) : null;

abstract class ApprovalStorage implements ApplicationMcpApprovals {
  protected abstract query(
    sql: string,
    values: (string | number | null)[]
  ): Promise<Record<string, unknown>[]>;
  protected abstract write(sql: string, values: (string | number | null)[]): Promise<void>;
  async get(owner: AppOwner, id: string) {
    const actor = appOwnerSchema.parse(owner);
    appEntityIdSchema.parse(id);
    return parse(
      (
        await this.query(
          'SELECT record_json FROM mcp_application_approvals WHERE owner_kind=? AND owner_id=? AND id=?',
          [actor.kind, actor.id, id]
        )
      )[0]
    );
  }
  async find(owner: AppOwner, installationId: string, componentKey: string) {
    const actor = appOwnerSchema.parse(owner);
    appEntityIdSchema.parse(installationId);
    appKeySchema.parse(componentKey);
    return parse(
      (
        await this.query(
          'SELECT record_json FROM mcp_application_approvals WHERE owner_kind=? AND owner_id=? AND installation_id=? AND component_key=?',
          [actor.kind, actor.id, installationId, componentKey]
        )
      )[0]
    );
  }
  async save(record: ApplicationMcpApproval, expectedRevision: number | null) {
    const row = applicationMcpApprovalSchema.parse(record);
    if (row.revision !== (expectedRevision ?? 0) + 1)
      throw new McpBoundaryError('approval_conflict');
    if (expectedRevision === null)
      await this.write(
        'INSERT INTO mcp_application_approvals(id,owner_kind,owner_id,installation_id,component_key,revision,record_json) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id',
        [
          row.id,
          row.owner.kind,
          row.owner.id,
          row.installationId,
          row.componentKey,
          row.revision,
          JSON.stringify(row)
        ]
      );
    else
      await this.write(
        'UPDATE mcp_application_approvals SET revision=?,record_json=? WHERE id=? AND owner_kind=? AND owner_id=? AND installation_id=? AND component_key=? AND revision=? RETURNING id',
        [
          row.revision,
          JSON.stringify(row),
          row.id,
          row.owner.kind,
          row.owner.id,
          row.installationId,
          row.componentKey,
          expectedRevision
        ]
      );
  }
}
export class SqliteApplicationMcpApprovals extends ApprovalStorage {
  private constructor(private readonly db: SqliteDatabase) {
    super();
  }
  static async open(db: SqliteDatabase) {
    await applyDomainMigrations(db, 'application-mcp-approvals', [
      { version: 1, statements: [{ sql: applicationMcpApprovalTable }] }
    ]);
    return new SqliteApplicationMcpApprovals(db);
  }
  protected async query(sql: string, values: (string | number | null)[]) {
    return (await this.db.query(sql, values)).rows;
  }
  protected async write(sql: string, values: (string | number | null)[]) {
    try {
      await this.db.transaction([{ sql, params: values, expectRows: 1 }]);
    } catch (error) {
      if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
        throw new McpBoundaryError('approval_conflict');
      throw error;
    }
  }
}
export class PgApplicationMcpApprovals extends ApprovalStorage {
  constructor(private readonly pool: Pool) {
    super();
  }
  private sql(sql: string) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${++index}`);
  }
  protected async query(sql: string, values: (string | number | null)[]) {
    return (await this.pool.query(this.sql(sql), values)).rows;
  }
  protected async write(sql: string, values: (string | number | null)[]) {
    if ((await this.pool.query(this.sql(sql), values)).rowCount !== 1)
      throw new McpBoundaryError('approval_conflict');
  }
}
