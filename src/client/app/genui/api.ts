import { apiCommand, apiGet, apiResponse, apiErrorFromResponse } from '@keeco/shared/api';
import { productMeasurements } from '@keeco/shared/telemetry/product';
import type {
  SessionAnswerResult,
  SessionSurfaceView,
  SurfaceActionRequestView,
  SurfaceActionResult
} from '../session/types';

export interface GenuiDescriptor {
  generation?: 'model' | 'host-only';
  protocol: string;
  version: string;
  title: string;
  description: string;
  source: string;
  tags: string[];
  inputSchema: Record<string, unknown>;
  guidance: string;
  interaction: 'external-navigation' | 'session-action';
  example: { protocol: string; version: string; data: Record<string, unknown> };
}
export const getGenuiCatalog = () =>
  apiGet<{ items: GenuiDescriptor[] }>('/api/v1/genui/protocols');
export const getSurface = (surfaceId: string) =>
  apiGet<{ surface: SessionSurfaceView }>(
    `/api/v1/genui/surfaces/${encodeURIComponent(surfaceId)}`
  );
export async function actOnSurface(
  surfaceId: string,
  body: SurfaceActionRequestView
): Promise<SurfaceActionResult> {
  const response = await apiResponse(
    `/api/v1/genui/surfaces/${encodeURIComponent(surfaceId)}/actions`,
    { method: 'POST', body }
  );
  if (response.status === 409) {
    const conflict = (await response.json()) as { dataRevision: number };
    return { outcome: 'conflict', dataRevision: conflict.dataRevision };
  }
  if (!response.ok) throw await apiErrorFromResponse(response);
  return ((await response.json()) as { result: SurfaceActionResult }).result;
}

export async function answerSessionQuestions(
  sessionId: string,
  answers: { questionId: string; answer: string }[]
): Promise<SessionAnswerResult> {
  const result = await apiCommand<SessionAnswerResult>(
    `/api/v1/genui/sessions/${encodeURIComponent(sessionId)}/questions/answers`,
    { answers }
  );
  if (result.outcome === 'answered' || result.outcome === 'replay')
    for (const { questionId } of answers) productMeasurements.handled('question', questionId);
  return result;
}

export async function answerSessionQuestion(
  sessionId: string,
  questionId: string,
  input: { answer: unknown; followUp?: boolean }
): Promise<SessionAnswerResult> {
  const result = await apiCommand<SessionAnswerResult>(
    `/api/v1/genui/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(
      questionId
    )}/answers`,
    input
  );
  if (result.outcome === 'answered' || result.outcome === 'replay')
    productMeasurements.handled('question', questionId);
  return result;
}

/**
 * Decide a pending tool approval surfaced by a call item. The
 * requestDigest comes verbatim from the item's approval payload — the
 * server refuses a stale digest, so a raced or repeated decision can
 * never apply blindly. Approving resumes the parked run through the
 * same durable approvals port the run ledger owns.
 */
export async function decideRunApproval(
  runId: string,
  callId: string,
  input: {
    requestDigest: string;
    decision: 'approved' | 'rejected' | 'remember' | 'task';
    offerDigest?: string;
  }
): Promise<{ outcome: string }> {
  if (input.decision === 'remember' || input.decision === 'task') {
    const result = await apiCommand<{ outcome: string }>(
      `/api/v1/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(callId)}/remember`,
      {
        requestDigest: input.requestDigest,
        decision: 'approved',
        offerDigest: input.offerDigest,
        taskOnly: input.decision === 'task'
      }
    );
    window.dispatchEvent(new Event('keeco:authorizations-changed'));
    return result;
  }
  return apiCommand(
    `/api/v1/genui/runs/${encodeURIComponent(runId)}/permissions/${encodeURIComponent(callId)}`,
    input
  );
}
