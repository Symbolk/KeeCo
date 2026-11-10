import type { AuditPayload } from './common';

// ---- Audit ----

export interface AuditEntry {
  id: string;
  tenantId?: string;
  tenantName?: string;
  actorId?: string;
  actorEmail?: string;
  action: string;
  resourceType?: string;
  resourceId?: string;
  detail?: string;
  payload?: AuditPayload;
  /** Invite expiry projected for enterprise_code.issue. The invite secret is never included. */
  expiresAt?: string;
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
