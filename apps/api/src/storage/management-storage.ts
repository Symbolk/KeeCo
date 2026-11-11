import type { OpsStore } from './ops-store.js';
import { PgOpsStore } from './ops-store-pg.js';
import { SqliteOpsStore } from './ops-store-sqlite.js';
import { PgAdminDirectory } from './admin-directory-store-pg.js';
import { SqliteAdminDirectory } from './admin-directory-store-sqlite.js';
import type { AdminDirectoryStore } from './admin-directory-store.js';
import { PgMonthlyQuotaAdmin } from './monthly-quota-admin-store-pg.js';
import { SqliteMonthlyQuotaAdmin } from './monthly-quota-admin-store-sqlite.js';
import type { MonthlyQuotaAdminStore } from './monthly-quota-admin-store.js';
import { PgOrganizationTeams } from './organization-team-store-pg.js';
import { SqliteOrganizationTeams } from './organization-team-store-sqlite.js';
import type { OrganizationTeamStore } from './organization-team-store.js';
import { SqliteBudgetStorage, type SqliteBudgetTransaction } from './budget-store-sqlite.js';
import type { PoolClient } from 'pg';
import { PgEnterpriseAuthStore } from './enterprise-auth-store-pg.js';
import { SqliteEnterpriseAuthStore } from './enterprise-auth-store-sqlite.js';
import type { EnterpriseAuthStore } from './enterprise-auth-store.js';
import { PgUsageStatisticsStore } from './usage-statistics-store-pg.js';
import { SqliteUsageStatisticsStore } from './usage-statistics-store-sqlite.js';
import type { UsageStatisticsStore } from './usage-statistics-store.js';
import {
  PgBrandingStore,
  PgBrandingHostResolver,
  PgBrandingAuditWriter,
  PgBrandingTransactor,
  type BrandingServiceDeps
} from '@keeco/branding';
import { SqliteBranding } from './branding-store-sqlite.js';
import { PgLoginHostStore } from './login-host-store-pg.js';
import { SqliteLoginHostStore } from './login-host-store-sqlite.js';
import type { LoginHostStore } from './login-host-store.js';
import {
  PgTagStore,
  PgTagsTransactor,
  PgTagsAuditWriter,
  PgTagUsageReader,
  type TagsServiceDeps
} from '@keeco/tags';
import { SqliteTags } from './tag-store-sqlite.js';
import { PgAdminAuditStore } from './admin-audit-store-pg.js';
import { SqliteAdminAuditStore } from './admin-audit-store-sqlite.js';
import type { AdminAuditStore } from './admin-audit-store.js';
import { PgDatabaseMonitor } from './database-monitor-pg.js';
import { SqliteDatabaseMonitor } from './database-monitor-sqlite.js';
import type { DatabaseMonitor } from './database-monitor.js';
import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage/local';
import { PgTenantStore } from './tenant-store-pg.js';
import { SqliteTenantStore } from './tenant-store-sqlite.js';
import { PgModelGraphStore } from './model-graph-store-pg.js';
import { SqliteModelGraphStore } from './model-graph-store-sqlite.js';
import type { TenantStore } from './tenant-store.js';
import type { ModelGraphStore } from './model-graph-store.js';

/** Borrow the one application database. Adapters never open a second authority. */
export type ApplicationDatabase =
  { engine: 'postgresql'; pool: Pool } | { engine: 'sqlite'; database: SqliteDatabase };
export interface ManagementStorage<Tx> {
  ops: OpsStore;
  teams: OrganizationTeamStore<Tx>;
  directory: AdminDirectoryStore;
  monthly: MonthlyQuotaAdminStore<Tx>;
  usage: UsageStatisticsStore;
  enterpriseAuth: EnterpriseAuthStore;
  tags: Pick<TagsServiceDeps, 'store' | 'audit' | 'transactor' | 'usage'>;
  branding: Pick<BrandingServiceDeps, 'store' | 'hostResolver' | 'audit' | 'transactor'>;
  loginHosts: LoginHostStore;
  audit: AdminAuditStore;
  databaseMonitor: DatabaseMonitor;
  tenants: TenantStore;
  modelGraphs: ModelGraphStore;
}
export function managementStorage(database: {
  engine: 'postgresql';
  pool: Pool;
}): Promise<ManagementStorage<PoolClient>>;
export function managementStorage(database: {
  engine: 'sqlite';
  database: SqliteDatabase;
}): Promise<ManagementStorage<SqliteBudgetTransaction>>;
export async function managementStorage(
  database: ApplicationDatabase
): Promise<ManagementStorage<PoolClient> | ManagementStorage<SqliteBudgetTransaction>> {
  if (database.engine === 'postgresql')
    return {
      ops: new PgOpsStore(database.pool),
      directory: new PgAdminDirectory(database.pool),
      teams: new PgOrganizationTeams(database.pool),
      monthly: new PgMonthlyQuotaAdmin(database.pool),
      usage: new PgUsageStatisticsStore(database.pool),
      enterpriseAuth: new PgEnterpriseAuthStore(database.pool),
      tags: {
        store: new PgTagStore(database.pool),
        transactor: new PgTagsTransactor(database.pool),
        audit: new PgTagsAuditWriter(database.pool),
        usage: new PgTagUsageReader(database.pool)
      },
      branding: {
        store: new PgBrandingStore(database.pool),
        hostResolver: new PgBrandingHostResolver(database.pool),
        audit: new PgBrandingAuditWriter(database.pool),
        transactor: new PgBrandingTransactor(database.pool)
      },
      loginHosts: new PgLoginHostStore(database.pool),
      audit: new PgAdminAuditStore(database.pool),
      databaseMonitor: new PgDatabaseMonitor(database.pool),
      tenants: new PgTenantStore(database.pool),
      modelGraphs: new PgModelGraphStore(database.pool)
    };
  const budget = await SqliteBudgetStorage.open(database.database);
  const tags = await SqliteTags.open(database.database);
  const loginHosts = await SqliteLoginHostStore.open(database.database);
  const branding = await SqliteBranding.open(database.database);
  return {
    ops: await SqliteOpsStore.open(database.database),
    directory: await SqliteAdminDirectory.open(budget),
    teams: new SqliteOrganizationTeams(budget),
    monthly: new SqliteMonthlyQuotaAdmin(budget),
    usage: new SqliteUsageStatisticsStore(database.database),
    enterpriseAuth: await SqliteEnterpriseAuthStore.open(database.database),
    tags: { store: tags, transactor: tags, audit: tags, usage: tags },
    branding: { store: branding, hostResolver: branding, audit: branding, transactor: branding },
    loginHosts,
    audit: new SqliteAdminAuditStore(database.database),
    databaseMonitor: new SqliteDatabaseMonitor(database.database),
    tenants: await SqliteTenantStore.open(database.database),
    modelGraphs: await SqliteModelGraphStore.open(database.database)
  };
}
