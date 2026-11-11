import { ApiError } from '@keeco/shared/api/errors';
import type {
  CollaborationRunActivityView,
  CollaborationRunOutputDeltaView,
  CollaborationRunView,
  ProvideCollaborationRunInputRequest,
  StartCollaborationRunRequest
} from '@keeco/shared/api/types';

export interface CollaborationRunPlanningProgress {
  sequence: number;
  runId?: string;
  phase: 'analyzing' | 'planned' | 'responding' | 'preparing' | 'admitting';
  message: string;
  steps?: number;
}

export interface CollaborationRunLifecycleEvent {
  id: string;
  sequence: number;
  runId?: string;
  occurredAt?: string;
  lifecycle: 'context.compaction';
  cycleId: string;
  stage: 'started' | 'completed';
  trigger: 'admission' | 'host_round' | 'replan' | 'manual';
  dropped: {
    conversationTurns: number;
    observations: number;
  };
  memory: {
    status: 'pending' | 'updated' | 'unchanged' | 'unavailable' | 'failed';
  };
}

export interface CollaborationContextCompactionResult {
  accepted: true;
  created: boolean;
  collaborationId: string;
  runId?: string;
  cycleId?: string;
  memoryStatus?: CollaborationRunLifecycleEvent['memory']['status'];
}

export type CollaborationInputMode = 'steer' | 'queue' | 'auto';

export type CollaborationInputSource = 'composer' | 'form' | 'meeting_transcript' | 'meeting_end';

export interface AppendCollaborationInputRequest {
  collaborationId: string;
  expectedRunId?: string;
  mode: CollaborationInputMode;
  source?: CollaborationInputSource;
  text: string;
  userMessage?: string;
  attachmentIds?: string[];
  grants?: ProvideCollaborationRunInputRequest['grants'];
  /** Stable identity used for UI reconciliation and safe command replay. */
  clientMessageId?: string;
  /** Preserve this value when the caller retries after an uncertain transport result. */
  commandId?: string;
}

export interface CollaborationInputReceipt {
  createdAt?: string;
  accepted: true;
  created: boolean;
  collaborationId: string;
  inputId: string;
  messageId: string;
  clientMessageId?: string;
  requestedMode: CollaborationInputMode;
  delivery: 'next_step' | 'next_turn';
  status: 'pending' | 'applied' | 'promoted';
  sourceRunId: string;
  targetRunId?: string;
}

export type CollaborationRuntimeStatus =
  'disconnected' | 'connecting' | 'connected' | 'degraded' | 'reconnecting';

export interface CollaborationRuntimeEnvelope {
  version: 1;
  kind: 'command' | 'ack' | 'event' | 'error';
  type: string;
  id: string;
  scope: 'connection' | 'collaboration';
  collaborationId?: string;
  runId?: string;
  sequence?: number;
  correlationId?: string;
  sentAt?: string;
  occurredAt?: string;
  payload: unknown;
}

export interface CollaborationRunHandlers {
  onRun: (run: CollaborationRunView) => void;
  onProgress?: (progress: CollaborationRunPlanningProgress) => void;
  onLifecycle?: (event: CollaborationRunLifecycleEvent) => void;
  onTitle?: (title: string) => void;
}

export interface PendingCommand {
  resolve: (value: CollaborationRuntimeEnvelope) => void;
  reject: (reason: ApiError) => void;
  timer: ReturnType<typeof setTimeout>;
  envelope: CollaborationRuntimeEnvelope;
}

export interface PendingOutputDelta extends CollaborationRunOutputDeltaView {
  stepId: string;
  resetsOutput?: boolean;
}

export interface PendingActivityMutation {
  scope?: 'run' | 'step';
  type: 'upsert' | 'removed';
  epoch: number;
  activityId: string;
  parentActivityId: string;
  revision: number;
  stepId: string;
  turn: number;
  sequence: number;
  activity?: CollaborationRunActivityView;
  occurredAt?: string;
}

export interface ActivityVersionState {
  revision: number;
  removed: boolean;
}

export type CollaborationMessageResult = CollaborationRunView | CollaborationInputReceipt;

export type SendCollaborationMessageRequest = StartCollaborationRunRequest & {
  source?: CollaborationInputSource;
};

export interface PositionedConversationActivity {
  activity: CollaborationRunActivityView;
  turn: number;
  sequence: number;
}
