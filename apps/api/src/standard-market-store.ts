import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import type { StandardPluginService } from '@keeco/plugin-platform';
import { standardMarketActor } from './plugin-market-standard.js';
import { standardMarketRelease } from './standard-market-catalog-projection.js';

export interface StandardInstallPlan {
  plan_ref: string;
  plan_digest: string;
  release_digest: string;
  source_namespace: string;
  package_key: string;
  expires_at: string;
  dependency_locks: unknown;
}
export interface StandardCommand {
  request_digest: string;
  installation_id: string;
  state: 'claimed' | 'succeeded' | 'failed';
  response: Record<string, unknown> | null;
}
/** Management request facts only. StandardPluginService remains the lifecycle authority. */
export interface StandardMarketStore {
  release(
    actor: { tenantId: string; userId: string },
    namespace: string,
    key: string
  ): Promise<{ release_digest: string; release_json: unknown } | null>;
  savePlan(tenantId: string, plan: StandardInstallPlan): Promise<void>;
  plan(tenantId: string, ref: string): Promise<StandardInstallPlan | null>;
  command(tenantId: string, key: string): Promise<StandardCommand | null>;
  claim(
    tenantId: string,
    key: string,
    digest: string,
    installationId: string,
    version: number
  ): Promise<boolean>;
  settle(
    tenantId: string,
    key: string,
    digest: string,
    response: Record<string, unknown>
  ): Promise<boolean>;
  fail(tenantId: string, key: string): Promise<void>;
}

export class PgStandardMarketStore implements StandardMarketStore {
  constructor(private readonly pool: Pool) {}
  async release(actor: { tenantId: string }, namespace: string, key: string) {
    return (
      (
        await this.pool.query<{ release_digest: string; release_json: unknown }>(
          `SELECT c.release_digest,r.release_json FROM plugin_market_catalog_entries c LEFT JOIN plugin_market_releases r
       ON r.tenant_id=c.tenant_id AND r.source_namespace=c.source_namespace AND r.package_key=c.package_key
       AND r.release_id=c.release_id AND r.release_digest=c.release_digest
       WHERE c.tenant_id=$1 AND c.source_namespace=$2 AND c.package_key=$3`,
          [actor.tenantId, namespace, key]
        )
      ).rows[0] ?? null
    );
  }
  async savePlan(tenant: string, p: StandardInstallPlan) {
    await this.pool.query(
      `INSERT INTO plugin_market_install_plans(tenant_id,plan_ref,plan_digest,release_digest,source_namespace,package_key,expires_at,dependency_locks) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        tenant,
        p.plan_ref,
        p.plan_digest,
        p.release_digest,
        p.source_namespace,
        p.package_key,
        p.expires_at,
        JSON.stringify(p.dependency_locks)
      ]
    );
  }
  async plan(tenant: string, ref: string) {
    return (
      (
        await this.pool.query<StandardInstallPlan>(
          'SELECT plan_ref,plan_digest,release_digest,source_namespace,package_key,expires_at,dependency_locks FROM plugin_market_install_plans WHERE tenant_id=$1 AND plan_ref=$2',
          [tenant, ref]
        )
      ).rows[0] ?? null
    );
  }
  async command(tenant: string, key: string) {
    return (
      (
        await this.pool.query<StandardCommand>(
          "SELECT request_digest,installation_id,state,response FROM plugin_market_standard_commands WHERE tenant_id=$1 AND action='activate' AND idempotency_key=$2",
          [tenant, key]
        )
      ).rows[0] ?? null
    );
  }
  async claim(tenant: string, key: string, digest: string, id: string, version: number) {
    return (
      (
        await this.pool.query(
          `INSERT INTO plugin_market_standard_commands(tenant_id,action,idempotency_key,request_digest,installation_id,expected_control_version,state) VALUES($1,'activate',$2,$3,$4,$5,'claimed') ON CONFLICT(tenant_id,action,idempotency_key) DO NOTHING`,
          [tenant, key, digest, id, version]
        )
      ).rowCount === 1
    );
  }
  async settle(tenant: string, key: string, digest: string, response: Record<string, unknown>) {
    return (
      (
        await this.pool.query(
          `UPDATE plugin_market_standard_commands SET state='succeeded',response=$4::jsonb,updated_at=now() WHERE tenant_id=$1 AND action='activate' AND idempotency_key=$2 AND request_digest=$3 AND state='claimed'`,
          [tenant, key, digest, JSON.stringify(response)]
        )
      ).rowCount === 1
    );
  }
  async fail(tenant: string, key: string) {
    await this.pool.query(
      "UPDATE plugin_market_standard_commands SET state='failed',updated_at=now() WHERE tenant_id=$1 AND action='activate' AND idempotency_key=$2 AND state='claimed'",
      [tenant, key]
    );
  }
}

export class SqliteStandardMarketStore implements StandardMarketStore {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly service: StandardPluginService
  ) {}
  static async open(db: SqliteDatabase, service: StandardPluginService) {
    await db.migrate('standard-plugin-management', 1, [
      {
        sql: 'CREATE TABLE plugin_market_install_plans(tenant_id TEXT NOT NULL,plan_ref TEXT NOT NULL,facts TEXT NOT NULL,PRIMARY KEY(tenant_id,plan_ref))'
      },
      {
        sql: 'CREATE TABLE plugin_market_standard_commands(tenant_id TEXT NOT NULL,idempotency_key TEXT NOT NULL,facts TEXT NOT NULL,PRIMARY KEY(tenant_id,idempotency_key))'
      }
    ]);
    return new SqliteStandardMarketStore(db, service);
  }
  async release(actor: { tenantId: string; userId: string }, namespace: string, key: string) {
    if (namespace !== 'agent-plugins') return null;
    const revision = (await this.service.listRevisions(standardMarketActor(actor))).find(
      (row) => row.packageKey === key
    );
    if (!revision) return null;
    const release = standardMarketRelease(revision);
    return { release_digest: release.releaseDigest, release_json: release.release };
  }
  async savePlan(tenant: string, plan: StandardInstallPlan) {
    await this.db.query('INSERT INTO plugin_market_install_plans VALUES(?,?,?)', [
      tenant,
      plan.plan_ref,
      JSON.stringify(plan)
    ]);
  }
  async plan(tenant: string, ref: string): Promise<StandardInstallPlan | null> {
    const row = (
      await this.db.query(
        'SELECT facts FROM plugin_market_install_plans WHERE tenant_id=? AND plan_ref=?',
        [tenant, ref]
      )
    ).rows[0];
    return row ? JSON.parse(String(row.facts)) : null;
  }
  async command(tenant: string, key: string): Promise<StandardCommand | null> {
    const row = (
      await this.db.query(
        'SELECT facts FROM plugin_market_standard_commands WHERE tenant_id=? AND idempotency_key=?',
        [tenant, key]
      )
    ).rows[0];
    return row ? JSON.parse(String(row.facts)) : null;
  }
  async claim(tenant: string, key: string, digest: string, id: string, _version: number) {
    const row: StandardCommand = {
      request_digest: digest,
      installation_id: id,
      state: 'claimed',
      response: null
    };
    return (
      (
        await this.db.query(
          'INSERT INTO plugin_market_standard_commands VALUES(?,?,?) ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING tenant_id',
          [tenant, key, JSON.stringify(row)]
        )
      ).rows.length === 1
    );
  }
  async settle(tenant: string, key: string, digest: string, response: Record<string, unknown>) {
    return (
      (
        await this.db.query(
          `UPDATE plugin_market_standard_commands SET facts=json_set(facts,'$.state','succeeded','$.response',json(?)) WHERE tenant_id=? AND idempotency_key=? AND json_extract(facts,'$.request_digest')=? AND json_extract(facts,'$.state')='claimed' RETURNING tenant_id`,
          [JSON.stringify(response), tenant, key, digest]
        )
      ).rows.length === 1
    );
  }
  async fail(tenant: string, key: string) {
    await this.db.query(
      `UPDATE plugin_market_standard_commands SET facts=json_set(facts,'$.state','failed') WHERE tenant_id=? AND idempotency_key=? AND json_extract(facts,'$.state')='claimed'`,
      [tenant, key]
    );
  }
}
