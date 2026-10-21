/** One admission controller for desktop and Session. Only server credentials name sends. */
import { ApiError } from '@keeco/shared/api';
import {
  createSessionDraft,
  getSessionSubmissionStatus,
  submitSessionInput,
  type SessionSubmitInputRequest
} from './sessionApi';
import type { SessionSubmissionAccepted, SessionSubmissionStatus } from './types';

type Body = Omit<SessionSubmitInputRequest, 'submissionToken'>;
type Attempt = {
  body: string;
  token: string;
  unknownOutcome?: boolean;
  recoveredSessionId?: string;
};
const attempts = new Map<string, Attempt>();
const inFlight = new Set<string>();
const storageKey = (key: string) => `keeco.session.submission.${key}`;
function readAttempt(key: string): Attempt | undefined {
  const cached = attempts.get(key);
  if (cached) return cached;
  try {
    const raw = window.sessionStorage.getItem(storageKey(key));
    if (!raw) return undefined;
    const saved: unknown = JSON.parse(raw);
    if (
      !saved ||
      typeof saved !== 'object' ||
      !('token' in saved) ||
      !('body' in saved) ||
      typeof saved.token !== 'string' ||
      saved.token.length < 16 ||
      saved.token.length > 200 ||
      typeof saved.body !== 'string' ||
      saved.body.length > 500_000
    )
      return undefined;
    const body: unknown = JSON.parse(saved.body);
    if (
      !body ||
      typeof body !== 'object' ||
      !('text' in body) ||
      typeof body.text !== 'string' ||
      !('kind' in body) ||
      !['advance', 'steer', 'queue', 'context'].includes(String(body.kind))
    )
      return undefined;
    const attempt: Attempt = { token: saved.token, body: saved.body, unknownOutcome: true };
    attempts.set(key, attempt);
    return attempt;
  } catch {
    return undefined;
  }
}
function saveAttempt(key: string, attempt: Attempt): void {
  attempts.set(key, attempt);
  try {
    window.sessionStorage.setItem(storageKey(key), JSON.stringify(attempt));
  } catch {
    /* in-memory retry remains available */
  }
}
function forgetAttempt(key: string): void {
  attempts.delete(key);
  try {
    window.sessionStorage.removeItem(storageKey(key));
  } catch {
    /* best effort */
  }
}
export function pendingSessionSubmission(key: string): { text: string } | null {
  const attempt = readAttempt(key);
  if (!attempt) return null;
  try {
    return { text: (JSON.parse(attempt.body) as Body).text };
  } catch {
    return null;
  }
}
/** Explicit retry gesture reuses the original attachment versions and options. */
export async function retryPendingSessionSubmission(
  key: string
): Promise<SessionSubmissionAccepted> {
  const attempt = readAttempt(key);
  if (!attempt) throw new Error('没有待确认的发送。');
  return sendSessionInput(key, JSON.parse(attempt.body) as Body);
}
export async function recoverSessionSubmission(
  key: string
): Promise<SessionSubmissionStatus | null> {
  const attempt = readAttempt(key);
  if (!attempt) return null;
  const status = await submissionStatus(attempt.token);
  if (status.status === 'accepted' && status.sessionId) {
    attempt.recoveredSessionId = status.sessionId;
    saveAttempt(key, attempt);
  }
  return status;
}

export class AcceptedSessionSubmissionError extends Error {
  constructor(readonly sessionId: string) {
    super('上一次内容已发送。打开会话查看结果，当前草稿已保留。');
  }
}

/** Only acknowledge the exact server-confirmed result exposed by the recovery link. */
export function acknowledgeRecoveredSubmission(key: string, sessionId: string): void {
  if (readAttempt(key)?.recoveredSessionId === sessionId) forgetAttempt(key);
}

async function submissionStatus(token: string): Promise<SessionSubmissionStatus> {
  try {
    return await getSessionSubmissionStatus(token);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { status: 'not_found' };
    throw error;
  }
}

function refusalCode(error: ApiError): string | undefined {
  const body = error.body;
  if (!body || typeof body !== 'object' || !('error' in body)) return undefined;
  const detail = body.error;
  if (!detail || typeof detail !== 'object' || !('code' in detail)) return undefined;
  // Session preflight wraps the execution authority's refusal. Only use its
  // reason to select known public copy; never display arbitrary diagnostics.
  if (detail.code === 'model_admission_refused' && 'message' in detail)
    return typeof detail.message === 'string' ? detail.message : undefined;
  return typeof detail.code === 'string' ? detail.code : undefined;
}

export function presentSessionSubmissionError(error: unknown): string {
  if (error instanceof ApiError) {
    if (refusalCode(error) === 'external_agent_not_ready')
      return '所选本地智能体当前不可用，请到智能体 → 本地智能体重新扫描，并检查连接；操作授权在设置 → 能力与授权中管理。任务内容已保留。';
    if (refusalCode(error) === 'external_agent_selection_unavailable')
      return '当前入口不支持这次外部智能体选择。请在桌面端单独发送文本任务，任务内容已保留。';
    if (refusalCode(error) === 'document_selection_stale')
      return '文档已更新，请重新选择需要修改的内容。修改要求已保留。';
    if (refusalCode(error) === 'document_collaboration_unavailable')
      return '无法提交文档修改，请使用默认助手并确认文档工具可用。';
    if (refusalCode(error) === 'document_selection_not_authorized')
      return '这份文档已不可访问，请检查文件权限。修改要求已保留。';
    if (refusalCode(error) === 'steer_not_supported')
      return '当前执行流程无法在运行中接收补充。请改为下一轮发送，输入内容已保留。';
    if (
      ['model_parameters_invalid', 'model_parameter_profile_drift'].includes(
        refusalCode(error) ?? ''
      )
    )
      return '当前模型不支持这些执行参数，请检查模型设置后重试。输入内容已保留。';
    if (refusalCode(error) === 'model_not_authorized')
      return '当前模型无法用于这次请求，请检查模型权限或智能体的已发布配置后重试。';
    if (error.status === 401) return '登录已失效，请重新登录后发送。';
    if (error.status === 403) return '你暂无权限执行这次请求，请检查所选资源的访问权限。';
    return '发送失败，请稍后重试。';
  }
  return error instanceof Error ? error.message : '发送失败，请稍后重试。';
}

export async function sendSessionInput(
  key: string,
  body: Body
): Promise<SessionSubmissionAccepted> {
  if (inFlight.has(key)) throw new Error('上一次发送仍在进行，请稍候。');
  inFlight.add(key);
  try {
    const serialized = JSON.stringify(body);
    let previous = readAttempt(key);
    if (previous && previous.body !== serialized) {
      const status = await submissionStatus(previous.token);
      if (status.status === 'accepted') {
        if (status.sessionId) {
          previous.recoveredSessionId = status.sessionId;
          saveAttempt(key, previous);
          throw new AcceptedSessionSubmissionError(status.sessionId);
        }
        throw new Error('上一次内容已发送，正在等待会话凭据恢复，请稍后重试。');
      }
      if (!['explicitly_not_accepted', 'not_accepted', 'not_found'].includes(status.status))
        throw new Error('上一次发送结果仍待确认，请保留原内容后重试。');
      forgetAttempt(key);
      previous = undefined;
    }
    if (!previous) {
      const draft = await createSessionDraft();
      previous = { body: serialized, token: draft.submissionToken };
      saveAttempt(key, previous);
    }
    try {
      const result = await submitSessionInput({ ...body, submissionToken: previous.token });
      forgetAttempt(key);
      return result;
    } catch (error) {
      // A synchronous refusal on the first attempt is definitive. After a
      // lost response, however, even a later auth/validation refusal cannot
      // disprove the first attempt's acceptance.
      const refused =
        error instanceof ApiError &&
        ([400, 401, 403, 404, 422].includes(error.status) ||
          (error.status === 409 &&
            ['target_settled', 'control_revision_conflict', 'session_not_writable'].includes(
              refusalCode(error) ?? ''
            )));
      if (refused && !previous.unknownOutcome) {
        forgetAttempt(key);
        throw error;
      }
      previous.unknownOutcome = true;
      saveAttempt(key, previous);
      // An expired *unconsumed* draft can be replaced; accepted-token replay
      // is resolved by the server before expiry. Other ambiguous outcomes keep it.
      if (error instanceof ApiError && error.status === 410) {
        const status = await submissionStatus(previous.token);
        if (
          status.status !== 'accepted' &&
          ['explicitly_not_accepted', 'not_accepted', 'not_found'].includes(status.status)
        ) {
          const draft = await createSessionDraft();
          saveAttempt(key, {
            body: serialized,
            token: draft.submissionToken,
            unknownOutcome: true
          });
          const result = await submitSessionInput({
            ...body,
            submissionToken: draft.submissionToken
          });
          forgetAttempt(key);
          return result;
        }
      }
      // A 409 can mean the token was already consumed, and an auth failure
      // cannot prove non-acceptance. Never discard an ambiguous credential.
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
        try {
          const status = await submissionStatus(previous.token);
          if (['explicitly_not_accepted', 'not_accepted', 'not_found'].includes(status.status))
            forgetAttempt(key);
        } catch {
          /* Preserve the original error and the retry credential. */
        }
      }
      throw error;
    }
  } finally {
    inFlight.delete(key);
  }
}
