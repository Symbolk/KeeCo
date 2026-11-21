import { apiCommand, apiQuery, apiRequest } from '@keeco/shared/api/client';
import type {
  AnswerWorkflowQuestionRequest,
  DecideWorkflowHumanTaskRequest,
  ResolveUnknownWorkflowEffectRequest,
  SignalWorkflowExecutionRequest,
  TriggerWorkflowExecutionRequest,
  UnknownWorkflowEffectResolutionCandidate,
  WorkflowEffectResolutionView,
  WorkflowExecutionObservationView,
  WorkflowExecutionResultView,
  WorkflowExecutionView,
  WorkflowHumanTaskView,
  WorkflowWaitSubscriptionView
} from '@keeco/shared/api/types';
import { asQuery } from '@keeco/shared/api/queryParams';

export const runtimeExecutionsApi = {
  list: (params?: {
    runtimeRevisionId?: string;
    status?: string;
    limit?: number;
    cursor?: string;
  }) =>
    apiQuery<{ items: WorkflowExecutionView[]; nextCursor: string | null }>(
      '/api/runtime/v1/executions',
      {
        query: asQuery(params)
      }
    ),
  getObservation: (executionId: string) =>
    apiQuery<WorkflowExecutionObservationView>('/api/runtime/v1/executions/observation', {
      query: { executionID: executionId }
    }),
  get: (executionId: string) =>
    apiQuery<WorkflowExecutionView>('/api/runtime/v1/executions/detail', {
      query: { executionID: executionId }
    }),
  getResult: (executionId: string) =>
    apiQuery<WorkflowExecutionResultView>('/api/runtime/v1/executions/result', {
      query: { executionID: executionId }
    }),
  cancel: (executionId: string, expectedVersion: number) =>
    apiCommand<WorkflowExecutionView>(
      '/api/runtime/v1/executions/cancel',
      { expectedVersion },
      { query: { executionID: executionId } }
    ),
  getUnknownEffectResolutionCandidate: (executionId: string, effectId: string) =>
    apiQuery<UnknownWorkflowEffectResolutionCandidate>(
      '/api/runtime/v1/executions/effects/resolve',
      { query: { executionID: executionId, effectID: effectId } }
    ),
  resolveUnknownEffect: (executionId: string, body: ResolveUnknownWorkflowEffectRequest) =>
    apiCommand<WorkflowEffectResolutionView>('/api/runtime/v1/executions/effects/resolve', body, {
      query: { executionID: executionId }
    }),
  signal: (executionId: string, body: SignalWorkflowExecutionRequest) =>
    apiCommand<WorkflowWaitSubscriptionView>('/api/runtime/v1/executions/signals', body, {
      query: { executionID: executionId }
    }),
  answerQuestion: (executionId: string, body: AnswerWorkflowQuestionRequest) =>
    apiCommand<WorkflowWaitSubscriptionView>('/api/runtime/v1/executions/question-answer', body, {
      query: { executionID: executionId }
    }),
  decideHumanTask: (humanTaskId: string, body: DecideWorkflowHumanTaskRequest) =>
    apiCommand<WorkflowHumanTaskView>('/api/runtime/v1/human-tasks/decisions', body, {
      query: { humanTaskID: humanTaskId }
    }),
  trigger: (body: TriggerWorkflowExecutionRequest) =>
    apiCommand<WorkflowExecutionView>('/api/runtime/v1/executions', body),
  findDelivery: (runtimeRevisionId: string, deliveryKey: string) =>
    apiRequest<{ execution: WorkflowExecutionView | null }>('/api/runtime/v1/executions/delivery', {
      query: { runtimeRevisionId, deliveryKey },
      recoverRead: true
    })
};
