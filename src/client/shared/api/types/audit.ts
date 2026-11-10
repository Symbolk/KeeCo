import type { AuditPayload } from './common';

// ---- Audit ----

export interface AuditEntry {
  id: string;
  tenantId?: string;
  actorId?: string;
  actorEmail?: string;
  action: string;
  resourceType?: string;
  resourceId?: string;
  detail?: string;
  payload?: AuditPayload;
  createdAt: string;
}

export interface AuditQueryParams {
  tenantId?: string;
  id?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  limit?: number;
  offset?: number;
}
