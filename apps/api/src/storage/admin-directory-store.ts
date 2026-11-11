import type { LoginEventReader } from './login-event-reader.js';
import type { BudgetRow } from '@keeco/usage';
export interface AdminUserDirectoryStore {
  users(
    tenantId: string,
    query: {
      status: string;
      search: string;
      limit: number | null;
      offset: number;
      canReadLogins: boolean;
    }
  ): Promise<{ data: Record<string, unknown>[]; total: number }>;
}
export interface OrganizationDirectoryStore {
  teamRows(tenantId: string, id?: string): Promise<BudgetRow[]>;
  quota(tenantId: string): Promise<BudgetRow | undefined>;
  members(
    tenantId: string,
    month: string,
    defaultTokens: string,
    defaultCost: string
  ): Promise<BudgetRow[]>;
}
export interface AdminDirectoryStore
  extends AdminUserDirectoryStore, OrganizationDirectoryStore, LoginEventReader {
  tenantKind(tenantId: string): Promise<string | undefined>;
  accountId(tenantId: string, userId: string): Promise<string | null>;
  changeMember(
    tenantId: string,
    userId: string,
    operation: 'delete' | 'suspend' | 'restore'
  ): Promise<boolean>;
  providerBills(tenantId: string): Promise<BudgetRow[]>;
}
