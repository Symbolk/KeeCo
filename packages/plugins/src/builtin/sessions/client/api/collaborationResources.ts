import { apiQuery, apiRequest } from '@keeco/shared/api/client';
import {
  type ResourceKind,
  type CollaborationResource,
  type SaveResourceRequest
} from '@keeco/shared/api/types/collaborationResources';

export const collaborationResourcesApi = {
  reconcile: (collaborationId: string, runIds: string[]) =>
    apiRequest<{ reconciled: boolean }>('/api/self/v1/collaboration-resources/reconcile', {
      body: { collaborationId, runIds }
    }),
  list: (collaborationId: string, kind: ResourceKind, offset = 0, query = '') =>
    apiQuery<{ data: CollaborationResource[]; hasMore: boolean; total: number }>(
      '/api/self/v1/collaboration-resources',
      {
        query: { collaborationId, kind, offset, limit: 100, query }
      }
    ),
  save: (body: SaveResourceRequest) =>
    apiRequest<CollaborationResource>('/api/self/v1/collaboration-resources', { body }),
  history: (collaborationId: string, resourceId: string, beforeRevision = 0) =>
    apiQuery<{ data: CollaborationResource[] }>('/api/self/v1/collaboration-resource-history', {
      query: { collaborationId, resourceId, beforeRevision }
    })
};
export type {
  ResourceKind,
  ResourceStatus,
  ResourceSource,
  CollaborationResource,
  SaveResourceRequest
} from '@keeco/shared/api/types/collaborationResources';
