import type { Pool } from 'pg';
import { pgExecutor } from '@keeco/storage';
import { type AppStorePgStatement } from './pg-statements.js';
import {
  appStoreInstallationSchema,
  appStoreOperationSchema,
  appStorePlanSchema,
  appStoreInstallationRevisionSchema,
  appStoreOwnerSchema,
  type AppStoreInstallation,
  type AppStoreOperation,
  type AppStorePlan,
  type AppStoreOwner,
  type AppStoreInstallationRevision
} from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { AppStoreError } from './catalog.js';
import { outstandingPreparationBindings } from './preparation-binding.js';
import type { AppStoreInstallationResult } from './installations.js';
import { requireId, validate } from './pg-installation-planning.js';

type Parser<T> = { parse(value: unknown): T };

export class PgInstallationRecords {
  constructor(readonly pool: Pool) {}

  async owned<T>(
    table: string,
    owner: AppStoreOwner,
    id: string,
    schema: Parser<T>
  ): Promise<T | null> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(id);
    return this.read(
      table,
      'id=$1 AND owner_kind=$2 AND owner_id=$3',
      [id, actor.kind, actor.id],
      schema
    );
  }
  async read<T>(
    table: string,
    condition: string,
    params: string[],
    schema: Parser<T>
  ): Promise<T | null> {
    const row = (
      await pgExecutor(this.pool).query(
        `SELECT record_json FROM ${table} WHERE ${condition}`,
        params
      )
    ).rows[0];
    return row ? schema.parse(JSON.parse(String(row['record_json']))) : null;
  }
  plan(owner: AppStoreOwner, id: string): Promise<AppStorePlan | null> {
    return this.owned('plugin_resource_install_plans', owner, id, appStorePlanSchema);
  }
  installation(owner: AppStoreOwner, id: string): Promise<AppStoreInstallation | null> {
    return this.owned('plugin_resource_installations', owner, id, appStoreInstallationSchema);
  }
  operation(owner: AppStoreOwner, id: string): Promise<AppStoreOperation | null> {
    return this.owned('plugin_resource_install_operations', owner, id, appStoreOperationSchema);
  }
  async revision(owner: AppStoreOwner, id: string): Promise<AppStoreInstallationRevision | null> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(id);
    const row = (
      await pgExecutor(this.pool).query(
        `SELECT r.record_json FROM plugin_resource_install_revisions r JOIN plugin_resource_installations i
      ON i.id=r.installation_id WHERE r.id=$1 AND i.owner_kind=$2 AND i.owner_id=$3`,
        [id, actor.kind, actor.id]
      )
    ).rows[0];
    return row
      ? appStoreInstallationRevisionSchema.parse(JSON.parse(String(row['record_json'])))
      : null;
  }
  async byItem(
    owner: AppStoreOwner,
    itemId: string,
    selection?: string | null
  ): Promise<AppStoreInstallation | null> {
    if (selection === null) return null;
    const rows = (
      await pgExecutor(this.pool).query(
        'SELECT record_json FROM plugin_resource_installations WHERE owner_kind=$1 AND owner_id=$2 AND item_id=$3',
        [owner.kind, owner.id, itemId]
      )
    ).rows
      .map((row) => appStoreInstallationSchema.parse(JSON.parse(String(row['record_json']))))
      .filter((row) => row.desiredState !== 'uninstalled');
    if (selection !== undefined) {
      const selected = rows.find((row) => row.id === selection);
      if (!selected) throw new AppStoreError('app_store_not_found');
      return selected;
    }
    if (rows.length > 1) throw new AppStoreError('app_store_installation_ambiguous');
    return rows[0] ?? null;
  }
  async requireInstallation(owner: AppStoreOwner, id: string): Promise<AppStoreInstallation> {
    const installation = await this.installation(owner, id);
    if (!installation) throw new AppStoreError('app_store_not_found');
    return installation;
  }
  async requirePlan(owner: AppStoreOwner, id: string): Promise<AppStorePlan> {
    const plan = await this.plan(owner, id);
    if (!plan) throw new AppStoreError('app_store_not_found');
    return plan;
  }
  rawOperation(id: string): Promise<AppStoreOperation | null> {
    requireId(id);
    return this.read('plugin_resource_install_operations', 'id=$1', [id], appStoreOperationSchema);
  }
  async outstandingBindings(installation: AppStoreInstallation) {
    if (!installation.target) return [];
    const history = (
      await pgExecutor(this.pool).query(
        `SELECT o.record_json,r.evidence_json,p.record_json AS plan_json FROM plugin_resource_install_operations o
       LEFT JOIN plugin_resource_install_receipts r ON r.operation_id=o.id AND r.attempt=o.attempt
       LEFT JOIN plugin_resource_install_plans p ON p.id=o.plan_id AND p.owner_kind=o.owner_kind AND p.owner_id=o.owner_id
       WHERE o.installation_id=$1 AND o.owner_kind=$2 AND o.owner_id=$3 ORDER BY o.control_revision`,
        [installation.id, installation.owner.kind, installation.owner.id]
      )
    ).rows;
    return outstandingPreparationBindings(
      history.map((row) => {
        let receipt: unknown = null;
        try {
          receipt = row['evidence_json'] ? JSON.parse(String(row['evidence_json'])) : null;
        } catch {
          /* A malformed receipt cannot acknowledge cleanup. */
        }
        return {
          operation: appStoreOperationSchema.parse(JSON.parse(String(row['record_json']))),
          plan: row['plan_json']
            ? appStorePlanSchema.parse(JSON.parse(String(row['plan_json'])))
            : null,
          receipt
        };
      }),
      installation.target
    );
  }
  installationWrite(
    next: AppStoreInstallation,
    previous: AppStoreInstallation | null
  ): AppStorePgStatement {
    return previous
      ? {
          sql: `UPDATE plugin_resource_installations SET control_revision=$1,operation_id=$2,record_json=$3 WHERE id=$4 AND control_revision=$5 AND operation_id=$6 AND record_json=$7 RETURNING id`,
          params: [
            next.controlRevision,
            next.operationId,
            JSON.stringify(next),
            previous.id,
            previous.controlRevision,
            previous.operationId,
            JSON.stringify(previous)
          ],
          expectRows: 1
        }
      : {
          sql: `INSERT INTO plugin_resource_installations(id,owner_kind,owner_id,item_id,control_revision,operation_id,record_json) VALUES($1,$2,$3,$4,$5,$6,$7)`,
          params: [
            next.id,
            next.owner.kind,
            next.owner.id,
            next.itemId,
            next.controlRevision,
            next.operationId,
            JSON.stringify(next)
          ],
          expectRows: 1
        };
  }
  operationWrite(next: AppStoreOperation, previous: AppStoreOperation | null): AppStorePgStatement {
    return previous
      ? {
          sql: `UPDATE plugin_resource_install_operations SET phase=$1,attempt=$2,lease_until=$3,record_json=$4,event_id=$5 WHERE id=$6 AND record_json=$7 RETURNING id`,
          params: [
            next.phase,
            next.attempt,
            next.leaseUntil,
            JSON.stringify(next),
            newEntityId(),
            next.id,
            JSON.stringify(previous)
          ],
          expectRows: 1
        }
      : {
          sql: `INSERT INTO plugin_resource_install_operations(id,installation_id,owner_kind,owner_id,plan_id,phase,control_revision,attempt,lease_until,record_json,event_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          params: [
            next.id,
            next.installationId,
            next.owner.kind,
            next.owner.id,
            next.planId,
            next.phase,
            next.controlRevision,
            next.attempt,
            next.leaseUntil,
            JSON.stringify(next),
            newEntityId()
          ],
          expectRows: 1
        };
  }
  currentGuard(operation: AppStoreOperation): AppStorePgStatement {
    return {
      sql: 'SELECT id FROM plugin_resource_installations WHERE id=$1 AND operation_id=$2 AND control_revision=$3',
      params: [operation.installationId, operation.id, operation.controlRevision],
      expectRows: 1
    };
  }
  leaseGuard(operation: AppStoreOperation, timestamp: string): AppStorePgStatement {
    return {
      sql: `SELECT id FROM plugin_resource_install_operations WHERE id=$1 AND phase='preparing' AND attempt=$2 AND lease_until>$3`,
      params: [operation.id, operation.attempt, timestamp],
      expectRows: 1
    };
  }
  async replay(
    owner: AppStoreOwner,
    key: string,
    inputDigest: string
  ): Promise<AppStoreInstallationResult | null> {
    const row = (
      await pgExecutor(this.pool).query(
        `SELECT input_digest,result_json FROM plugin_resource_install_commands WHERE owner_kind=$1 AND owner_id=$2 AND idempotency_key=$3`,
        [owner.kind, owner.id, key]
      )
    ).rows[0];
    if (!row) return null;
    if (row['input_digest'] !== inputDigest)
      throw new AppStoreError('app_store_idempotency_conflict');
    const result = JSON.parse(String(row['result_json'])) as {
      installation: unknown;
      operation: unknown;
    };
    return {
      installation: appStoreInstallationSchema.parse(result.installation),
      operation: appStoreOperationSchema.parse(result.operation)
    };
  }
  command(
    owner: AppStoreOwner,
    key: string,
    inputDigest: string,
    result: AppStoreInstallationResult
  ): AppStorePgStatement {
    return {
      sql: `INSERT INTO plugin_resource_install_commands(owner_kind,owner_id,idempotency_key,input_digest,operation_id,result_json) VALUES($1,$2,$3,$4,$5,$6)`,
      params: [owner.kind, owner.id, key, inputDigest, result.operation.id, JSON.stringify(result)],
      expectRows: 1
    };
  }
}
