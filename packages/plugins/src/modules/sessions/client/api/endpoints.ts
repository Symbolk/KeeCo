import { apiCommand, apiQuery, apiRemove } from '@keeco/shared/api/client';
import type {
  CollaborationEventView,
  CollaborationMessageView,
  CollaborationRunActivityHistoryPageView,
  CollaborationRuntimePluginsView,
  CollaborationRunView,
  CollaborationStateView,
  CollaborationSummaryView,
  CollaborationThreadView,
  CollaborationUsageView,
  CollaborationView,
  CollaboratorView,
  ListResponse,
  ReviseCollaborationPluginsRequest,
  ReviseCollaborationPluginsResult
} from '@keeco/shared/api/types';

export const collaborationRunsApi = {
  list: (limit = 20, agentId?: string, page?: { afterUpdatedAt?: string; afterId?: string }) =>
    apiQuery<ListResponse<CollaborationSummaryView>>('/api/self/v1/collaboration-runs', {
      query: {
        limit,
        agentId,
        afterUpdatedAt: page?.afterUpdatedAt,
        afterId: page?.afterId
      }
    }),
  delete: (collaborationId: string) =>
    apiRemove<{ collaborationId: string; status: 'deleted' }>(
      '/api/self/v1/collaboration-runs/delete',
      { query: { collaborationId } }
    ),
  state: (
    collaborationId: string,
    page?: { createdAt: string; runId: string; limit?: number },
    options?: Pick<RequestInit, 'signal'>
  ) =>
    apiQuery<CollaborationStateView>('/api/self/v1/collaboration-state', {
      signal: options?.signal,
      query: {
        collaborationId,
        beforeCreatedAt: page?.createdAt,
        beforeRunId: page?.runId,
        limit: page?.limit
      }
    }),
  run: (collaborationId: string, runId: string) =>
    apiQuery<CollaborationRunView>('/api/self/v1/collaboration-run', {
      query: { collaborationId: collaborationId, runId: runId }
    }),
  plugins: (collaborationId: string, runId: string) =>
    apiQuery<CollaborationRuntimePluginsView>('/api/self/v1/collaboration-runs/plugins', {
      query: { collaborationId, runId }
    }),
  revisePlugins: (body: ReviseCollaborationPluginsRequest) =>
    apiCommand<ReviseCollaborationPluginsResult>(
      '/api/self/v1/collaboration-runs/plugins/revisions',
      body
    ),
  activities: (
    collaborationId: string,
    runId: string,
    options: { before?: number; beforeActivityId?: string; limit?: number } = {}
  ) =>
    apiQuery<CollaborationRunActivityHistoryPageView>('/api/self/v1/collaboration-activities', {
      query: {
        collaborationId: collaborationId,
        runId: runId,
        before: options.before,
        beforeActivityId: options.beforeActivityId,
        limit: options.limit ?? 50
      }
    }),
  usage: (collaborationId: string) =>
    apiQuery<CollaborationUsageView>('/api/self/v1/collaboration-usage', {
      query: { collaborationId: collaborationId }
    })
};

export const collaborationsApi = {
  rename: (input: {
    collaborationId: string;
    name: string;
    expectedVersion: number;
    expectedName?: string;
  }) =>
    apiCommand<{ collaboration: CollaborationView; event: CollaborationEventView }>(
      '/api/self/v1/collaborations/rename',
      input
    ),
  list: (limit = 50) =>
    apiQuery<ListResponse<CollaborationView>>('/api/self/v1/collaborations', { query: { limit } }),
  get: (collaborationId: string) =>
    apiQuery<CollaborationView>('/api/self/v1/collaboration', { query: { collaborationId } }),
  create: (input: {
    name: string;
    kind?: CollaborationView['kind'];
    purpose?: CollaborationView['purpose'];
  }) =>
    apiCommand<{
      collaboration: CollaborationView;
      owner: CollaboratorView;
      mainThread: CollaborationThreadView;
    }>('/api/self/v1/collaborations', input),
  collaborators: (collaborationId: string) =>
    apiQuery<ListResponse<CollaboratorView>>('/api/self/v1/collaborators', {
      query: { collaborationId }
    }),
  addCollaborator: (input: {
    collaborationId: string;
    principalType: CollaboratorView['principal']['type'];
    principalId: string;
    role: CollaboratorView['role'];
    scope: CollaboratorView['scope'];
    scopeId?: string;
    reason?: string;
  }) =>
    apiCommand<{ collaborator: CollaboratorView; event: CollaborationEventView }>(
      '/api/self/v1/collaborators',
      input
    ),
  joinCollaborator: (input: { collaborationId: string }) =>
    apiCommand<{ collaborator: CollaboratorView; event: CollaborationEventView }>(
      '/api/self/v1/collaborators/join',
      input
    ),
  removeCollaborator: (input: {
    collaborationId: string;
    principalType: 'human' | 'agent';
    principalId: string;
  }) =>
    apiCommand<{ collaborator: CollaboratorView; event: CollaborationEventView }>(
      '/api/self/v1/collaborators/remove',
      input
    ),
  threads: (collaborationId: string) =>
    apiQuery<ListResponse<CollaborationThreadView>>('/api/self/v1/collaboration-threads', {
      query: { collaborationId }
    }),
  messages: (collaborationId: string, threadId: string, afterSequence = 0) =>
    apiQuery<ListResponse<CollaborationMessageView>>('/api/self/v1/collaboration-messages', {
      query: { collaborationId, threadId, afterSequence }
    }),
  events: (collaborationId: string, afterSequence = 0) =>
    apiQuery<ListResponse<CollaborationEventView>>('/api/self/v1/collaboration-events', {
      query: { collaborationId, afterSequence }
    })
};
