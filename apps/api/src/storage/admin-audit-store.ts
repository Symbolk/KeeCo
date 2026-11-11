export interface AdminAuditQuery {
  tenantId: string | null;
  id?: string | undefined;
  action?: string | undefined;
  resourceType?: string | undefined;
  resourceId?: string | undefined;
  limit: number;
  offset: number;
}
export type AdminAuditRow = {
  id: string;
  tenant_id: string;
  tenant_name: string | null;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  created_at: Date;
  invite_expires_at: string | null;
};
export interface AdminAuditStore {
  list(query: AdminAuditQuery): Promise<AdminAuditRow[]>;
}
