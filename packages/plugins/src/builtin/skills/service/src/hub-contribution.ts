import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';

export interface HubContribution {
  id: string;
  tenantId: string;
  accountId: string;
  sourceKey: string;
  skillId: string;
  communityUserId: string;
  remoteAssetId: string;
  slug: string;
  version: string;
  reviewStatus: string;
  requestDigest?: string;
  mode?: 'create' | 'update' | 'fork';
}
export interface HubContributionStore {
  get(
    tenantId: string,
    accountId: string,
    sourceKey: string,
    skillId: string,
    communityUserId: string
  ): Promise<HubContribution | null>;
  save(value: Omit<HubContribution, 'id'>): Promise<HubContribution>;
}
export class SqliteHubContributionStore implements HubContributionStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('skill-hub-contributions', 1, [
      {
        sql: `CREATE TABLE skill_hub_contributions(
      id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,account_id TEXT NOT NULL,source_key TEXT NOT NULL,
      skill_id TEXT NOT NULL,community_user_id TEXT NOT NULL,facts TEXT NOT NULL,
      UNIQUE(tenant_id,account_id,source_key,skill_id,community_user_id))`
      }
    ]);
    return new SqliteHubContributionStore(db);
  }
  async get(
    tenantId: string,
    accountId: string,
    sourceKey: string,
    skillId: string,
    communityUserId: string
  ) {
    const row = (
      await this.db.query(
        'SELECT facts FROM skill_hub_contributions WHERE tenant_id=? AND account_id=? AND source_key=? AND skill_id=? AND community_user_id=?',
        [tenantId, accountId, sourceKey, skillId, communityUserId]
      )
    ).rows[0];
    return row ? (JSON.parse(String(row.facts)) as HubContribution) : null;
  }
  async save(value: Omit<HubContribution, 'id'>) {
    return this.db.coordinate(
      `skill-contribution:${value.tenantId}:${value.accountId}:${value.skillId}`,
      async () => {
        const prior = await this.get(
          value.tenantId,
          value.accountId,
          value.sourceKey,
          value.skillId,
          value.communityUserId
        );
        const record = { ...value, id: prior?.id ?? newEntityId() };
        await this.db.query(
          `INSERT INTO skill_hub_contributions VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id,account_id,source_key,skill_id,community_user_id) DO UPDATE SET facts=excluded.facts`,
          [
            record.id,
            value.tenantId,
            value.accountId,
            value.sourceKey,
            value.skillId,
            value.communityUserId,
            JSON.stringify(record)
          ]
        );
        return record;
      }
    );
  }
}
export class PgHubContributionStore implements HubContributionStore {
  constructor(private readonly pool: Pool) {}
  async get(
    tenantId: string,
    accountId: string,
    sourceKey: string,
    skillId: string,
    communityUserId: string
  ) {
    const row = (
      await this.pool.query<{ facts: HubContribution }>(
        'SELECT facts FROM skill_hub_contributions WHERE tenant_id=$1 AND account_id=$2 AND source_key=$3 AND skill_id=$4 AND community_user_id=$5',
        [tenantId, accountId, sourceKey, skillId, communityUserId]
      )
    ).rows[0];
    return row?.facts ?? null;
  }
  async save(value: Omit<HubContribution, 'id'>) {
    const record = { ...value, id: newEntityId() };
    const result = await this.pool.query<{ facts: HubContribution }>(
      `INSERT INTO skill_hub_contributions VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(tenant_id,account_id,source_key,skill_id,community_user_id) DO UPDATE SET facts=excluded.facts || jsonb_build_object('id',skill_hub_contributions.id) RETURNING facts`,
      [
        record.id,
        value.tenantId,
        value.accountId,
        value.sourceKey,
        value.skillId,
        value.communityUserId,
        record
      ]
    );
    return result.rows[0]!.facts;
  }
}
