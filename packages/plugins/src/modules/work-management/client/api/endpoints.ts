import { apiQuery } from '@keeco/shared/api/client';
import type {
  CollaborationMatterContextView,
  ListResponse,
  MatterEventView,
  MatterGoalBindingView,
  MatterMemberView,
  MatterMemoryView,
  MatterView
} from '@keeco/shared/api/types';

export const mattersApi = {
  memory: (matterId: string) =>
    apiQuery<MatterMemoryView>('/api/self/v1/matter-memory', { query: { matterId } }),
  events: (matterId: string, after = 0) =>
    apiQuery<ListResponse<MatterEventView>>('/api/self/v1/matter-events', {
      query: { matterId, after, limit: 100 }
    }),
  list: (params: import('@keeco/shared/api/types').MatterListParams | number = 50) =>
    apiQuery<import('@keeco/shared/api/types').MatterListResponse>('/api/self/v1/matters', {
      query: typeof params === 'number' ? { limit: params } : { limit: 50, ...params }
    }),
  get: (matterId: string) => apiQuery<MatterView>('/api/self/v1/matter', { query: { matterId } }),
  stats: () =>
    apiQuery<import('@keeco/shared/api/types').MatterStatsView>('/api/self/v1/matter-stats'),
  documents: (matterId: string) =>
    apiQuery<import('@keeco/shared/api/types').MatterDocumentsResponse>(
      '/api/self/v1/matter-documents',
      {
        query: { matterId }
      }
    ),
  members: (matterId: string) =>
    apiQuery<ListResponse<MatterMemberView>>('/api/self/v1/matter-members', {
      query: { matterId }
    }),
  collaborationContext: (collaborationId: string) =>
    apiQuery<CollaborationMatterContextView>('/api/self/v1/collaboration-matter-context', {
      query: { collaborationId }
    }),
  facts: (matterId: string, effectiveOnly = false) =>
    apiQuery<ListResponse<import('@keeco/shared/api/types').MatterFactView>>(
      '/api/self/v1/matter-facts',
      {
        query: { matterId, effective: effectiveOnly ? 'true' : 'false' }
      }
    ),
  impact: (matterId: string, affectedKeys: string[] = []) =>
    apiQuery<ListResponse<import('@keeco/shared/api/types').MatterImpactView>>(
      '/api/self/v1/matter-impact',
      {
        query: { matterId, affectedKey: affectedKeys }
      }
    ),
  reentry: (matterId: string) =>
    apiQuery<{
      sections: import('@keeco/shared/api/types').MatterReentrySectionView[];
      cursor: import('@keeco/shared/api/types').MatterReentryCursorView;
    }>('/api/self/v1/matter-reentry', { query: { matterId } }),
  messageAssignments: (collaborationId: string) =>
    apiQuery<ListResponse<import('@keeco/shared/api/types').MatterMessageAssignmentView>>(
      '/api/self/v1/matter-message-assignments',
      { query: { collaborationId } }
    ),
  goalBindings: (matterId: string) =>
    apiQuery<ListResponse<MatterGoalBindingView>>('/api/self/v1/matter-goal-bindings', {
      query: { matterId }
    })
};
