export interface EnterpriseAuthStore {
  list(tenantId: string): Promise<Record<string, unknown>[]>;
  get(tenantId: string, provider: string): Promise<Record<string, unknown> | undefined>;
  put(values: unknown[]): Promise<void>;
  disable(tenantId: string, provider: string): Promise<void>;
}
