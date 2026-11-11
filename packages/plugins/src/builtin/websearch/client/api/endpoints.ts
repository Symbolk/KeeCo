import { apiQuery, apiUpsert } from '@keeco/shared/api/client';
import type {
  AuditEntry,
  ListResponse,
  UpdateWebSearchPolicyRequest,
  WebSearchACLPolicy,
  WebSearchOverview,
  WebSearchTenantPolicy
} from '@keeco/shared/api/types';

export const websearchApi = {
  audit: (offset: number) =>
    apiQuery<ListResponse<AuditEntry>>('/api/v1/websearch/audit', { query: { offset, limit: 25 } }),
  getPolicy: () => apiQuery<WebSearchTenantPolicy>('/api/v1/websearch/policy'),
  updatePolicy: (body: UpdateWebSearchPolicyRequest) =>
    apiUpsert<WebSearchTenantPolicy>('/api/v1/websearch/policy/upsert', body),
  getOverview: () => apiQuery<WebSearchOverview>('/api/v1/websearch/overview'),
  getACL: () => apiQuery<WebSearchACLPolicy>('/api/v1/websearch/acl'),
  updateACL: (body: WebSearchACLPolicy) =>
    apiUpsert<WebSearchACLPolicy>('/api/v1/websearch/acl/upsert', body)
};
