import { apiCommand, apiQuery, apiUpdate } from '@keeco/shared/api/client';
import type {
  AgentCatalogView,
  AgentExecutionObservationView,
  AgentExecutionResultView,
  AgentExecutionView,
  AgentGrant,
  AgentLaunchResult,
  AgentReleaseProjection,
  AvailableAgentGrant,
  CreateAgentGrantRequest,
  ExecutionPluginCatalogView,
  ListResponse,
  ReviseExecutionPluginsRequest,
  TenantAgentAdminView,
  TriggerAgentExecutionRequest,
  UpdateAgentGrantRequest,
  UpgradeAgentGrantRequest
} from '@keeco/shared/api/types';
import { asQuery } from '@keeco/shared/api/queryParams';

// ---- Agent catalog and grants ----

export const agentCenterApi = {
  listReleaseCatalog: (params?: { search?: string }) =>
    apiQuery<ListResponse<AgentReleaseProjection>>('/api/v1/agent-center/releases', {
      query: asQuery(params)
    }),
  listTenantGrants: (params?: { search?: string }) =>
    apiQuery<ListResponse<AvailableAgentGrant>>('/api/v1/agent-center/grants', {
      query: { ...asQuery(params), view: 'releases' }
    }),
  listSelfGrants: (params?: { search?: string }) =>
    apiQuery<ListResponse<AvailableAgentGrant>>('/api/self/v1/agent-center/grants', {
      query: asQuery(params)
    }),
  createGrant: (releaseId: string, body: CreateAgentGrantRequest) =>
    apiCommand<AgentGrant>('/api/v1/agent-center/releases/grants', body, {
      query: { releaseId: releaseId }
    }),
  updateGrant: (grantId: string, body: UpdateAgentGrantRequest) =>
    apiUpdate<AgentGrant>('/api/v1/agent-center/grants/update', body, {
      query: { grantId: grantId }
    }),
  upgradeGrant: (grantId: string, body: UpgradeAgentGrantRequest) =>
    apiCommand<AgentGrant>('/api/v1/agent-center/grants/upgrade', body, {
      query: { grantId: grantId }
    }),
  listSelfAgents: (params?: { search?: string }) =>
    apiQuery<ListResponse<AgentCatalogView>>('/api/self/v1/agent-center/agents', {
      query: asQuery(params)
    }),
  launch: (id: string) =>
    apiCommand<AgentLaunchResult>('/api/self/v1/agent-center/agents/launch', undefined, {
      query: { id: id }
    }),
  listTenantAgents: (params?: { search?: string }) =>
    apiQuery<ListResponse<TenantAgentAdminView>>('/api/v1/agent-center/agents', {
      query: asQuery(params)
    })
};

export const agentExecutionsApi = {
  trigger: (body: TriggerAgentExecutionRequest) =>
    apiCommand<AgentExecutionView>('/api/runtime/v1/agent-executions', body),
  get: (executionId: string) =>
    apiQuery<AgentExecutionView>('/api/runtime/v1/agent-executions/detail', {
      query: { executionID: executionId }
    }),
  getObservation: (executionId: string) =>
    apiQuery<AgentExecutionObservationView>('/api/runtime/v1/agent-executions/observation', {
      query: { executionID: executionId }
    }),
  getPlugins: (executionId: string) =>
    apiQuery<ExecutionPluginCatalogView>('/api/runtime/v1/agent-executions/plugins', {
      query: { executionID: executionId }
    }),
  revisePlugins: (body: ReviseExecutionPluginsRequest) =>
    apiCommand<ExecutionPluginCatalogView>(
      '/api/runtime/v1/agent-executions/plugins/revisions',
      body
    ),
  getResult: (executionId: string) =>
    apiQuery<AgentExecutionResultView>('/api/runtime/v1/agent-executions/result', {
      query: { executionID: executionId }
    }),
  cancel: (executionId: string, expectedVersion: number) =>
    apiCommand<AgentExecutionView>(
      '/api/runtime/v1/agent-executions/cancel',
      { expectedVersion },
      { query: { executionID: executionId } }
    )
};
