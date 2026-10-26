import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { z } from 'zod';
import { sessionEventsPageSchema } from '@keeco/contracts';
import { apiCommand, apiErrorFromResponse, ApiError, type RequestOptions } from '../../shared/api';
import * as local from './sessionApi';
import * as submissions from './submission';

const targetSchema = z.strictObject({ pairingId: z.uuidv7(), grantId: z.uuidv7(), deviceId: z.uuidv7(), sessionId: z.uuidv7() });
export type RemoteSessionTarget = z.infer<typeof targetSchema>;
export type SessionClient = ReturnType<typeof local.createSessionApi> & Pick<typeof local, 'answerSessionQuestions' | 'answerSessionQuestion' | 'decideRunApproval' | 'getSurface' | 'actOnSurface'>;
const Context = createContext<{ api: SessionClient; target: RemoteSessionTarget | null } | null>(null);
export function useSessionApi(): SessionClient { return useContext(Context)?.api ?? local; }
export function useSessionSubmission() {
  const scoped = useContext(Context);
  return useMemo(() => scoped?.target ? submissions.createSessionSubmission(scoped.api) : submissions, [scoped]);
}
export function useRemoteSession() { return useContext(Context)?.target ?? null; }
export function remoteSessionKey(target: RemoteSessionTarget) { return `${target.deviceId}:${target.pairingId}:${target.sessionId}`; }
export function remoteSessionLink(target: RemoteSessionTarget) {
  return `/session/${target.sessionId}?${new URLSearchParams({ device: target.deviceId, pairing: target.pairingId, grant: target.grantId })}`;
}

export function createRemoteSessionApi(target: RemoteSessionTarget): SessionClient {
  const invoke = async (path: string, options: RequestOptions = {}): Promise<Response> => {
    if (options.rawBody) throw new ApiError(403, '此资源未获远端授权');
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(options.query ?? {})) if (value != null) query[key] = String(value);
    const result = await apiCommand<{ status: number; body: unknown }>('/api/v1/connectors/devices/lan/sessions-request', {
      version: 1, pairingId: target.pairingId, grantId: target.grantId, targetDeviceId: target.deviceId, sessionId: target.sessionId,
      path, method: options.method ?? (options.body === undefined ? 'GET' : 'POST'), query,
      ...(options.body === undefined ? {} : { body: options.body })
    }, { signal: options.signal });
    return new Response(JSON.stringify(result.body), { status: result.status, headers: { 'content-type': 'application/json' } });
  };
  const request = async <T,>(path: string, options: RequestOptions = {}): Promise<T> => {
    const response = await invoke(path, options);
    if (!response.ok) throw await apiErrorFromResponse(response);
    return response.json() as Promise<T>;
  };
  const api = local.createSessionApi({
    apiResponse: invoke, apiRequest: request,
    apiGet: (path, options) => request(path, { ...options, method: 'GET' }),
    apiCommand: (path, body, options) => request(path, { ...options, method: 'POST', body })
  });
  const denied = async (): Promise<never> => { throw new ApiError(403, '此操作未获远端授权'); };
  return {
    ...api,
    answerSessionQuestions: (sessionId, answers) => request(`/api/v1/genui/sessions/${encodeURIComponent(sessionId)}/questions/answers`, { method: 'POST', body: { answers } }),
    answerSessionQuestion: (sessionId, questionId, input) => request(`/api/v1/genui/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/answers`, { method: 'POST', body: input }),
    decideRunApproval: (runId, callId, input) => input.decision === 'remember' ? denied() : request(`/api/v1/genui/runs/${encodeURIComponent(runId)}/permissions/${encodeURIComponent(callId)}`, { method: 'POST', body: input }),
    getSurface: denied, actOnSurface: denied,
    async streamSessionEvents(sessionId, cursor, handlers, signal) {
      let next = cursor;
      while (!signal.aborted) {
        try {
          const page = sessionEventsPageSchema.parse(await request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/events`, {
            method: 'GET', query: next ? { cursor: next } : { from: 'head' }, signal
          }));
          if (signal.aborted) return;
          handlers.onEnvelope({ kind: 'events', page });
          next = page.cursor;
          if (page.resyncRequired) return;
        } catch (error) {
          if (signal.aborted) return;
          handlers.onServerError?.(error instanceof ApiError && (error.status === 401 || error.status === 403) ? 'SESSION_REVOKED' : error instanceof ApiError && error.status === 404 ? 'session_not_found' : 'STREAM_DISCONNECTED');
          return;
        }
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
          const timer = setTimeout(done, 1000);
          signal.addEventListener('abort', done, { once: true });
        });
      }
    }
  };
}
export function SessionAccessProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const params = useParams();
  const value = useMemo(() => {
    const query = new URLSearchParams(location.search);
    const remote = query.has('device') || query.has('pairing') || query.has('grant');
    if (!remote) return { api: local, target: null };
    const parsed = targetSchema.safeParse({ deviceId: query.get('device'), pairingId: query.get('pairing'), grantId: query.get('grant'), sessionId: params.sessionId ?? params.id });
    if (!parsed.success) return null;
    return { target: parsed.data, api: createRemoteSessionApi(parsed.data) };
  }, [location.search, params.sessionId, params.id]);
  if (!value) return <p role="alert">设备会话地址无效</p>;
  return <Context.Provider value={value}><div className="sess-access-root" style={{ display: 'contents' }} key={value.target ? remoteSessionKey(value.target) + value.target.grantId : 'local'}>{children}</div></Context.Provider>;
}
