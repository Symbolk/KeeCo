import { beforeEach, expect, it, vi } from 'vitest';
const command = vi.hoisted(() => vi.fn());
vi.mock('../../shared/api', async () => ({
  ...(await vi.importActual<typeof import('../../shared/api')>('../../shared/api')),
  apiCommand: command
}));
import { ApiError } from '../../shared/api';
import {
  createRemoteSessionApi,
  remoteSessionKey,
  type RemoteSessionTarget
} from './SessionAccess';

// Backend-issued fixture identities; the UI never allocates entity IDs.
const target: RemoteSessionTarget = {
  deviceId: '019a1234-0000-7000-8000-000000000001',
  pairingId: '019a1234-0000-7000-8000-000000000002',
  grantId: '019a1234-0000-7000-8000-000000000003',
  sessionId: '019a1234-0000-7000-8000-000000000004'
};
beforeEach(() => {
  command.mockReset();
});
it('keeps original drafts and receipts bound to the explicit device and grant', async () => {
  const api = createRemoteSessionApi(target);
  command.mockResolvedValueOnce({ status: 201, body: { submissionToken: 'original-token' } });
  expect(await api.createSessionDraft()).toEqual({ submissionToken: 'original-token' });
  expect(command).toHaveBeenLastCalledWith(
    '/api/v1/connectors/devices/lan/sessions-request',
    expect.objectContaining({
      version: 1,
      targetDeviceId: target.deviceId,
      pairingId: target.pairingId,
      grantId: target.grantId,
      sessionId: target.sessionId,
      method: 'POST',
      path: '/api/v1/session-drafts'
    }),
    expect.anything()
  );
  command.mockResolvedValueOnce({
    status: 403,
    body: { error: { code: 'peer_resource_denied', message: '授权已撤销' } }
  });
  await expect(api.getSessionSubmissionStatus('original-token')).rejects.toMatchObject({
    status: 403
  });
  expect(command.mock.calls[1]?.[1]).toMatchObject({
    targetDeviceId: target.deviceId,
    grantId: target.grantId,
    path: '/api/v1/session-submissions/original-token'
  });
});
it('stops remote event reads on revocation and never falls back to local resources', async () => {
  const api = createRemoteSessionApi(target);
  command.mockRejectedValue(new ApiError(403, '授权已撤销'));
  const error = vi.fn();
  await api.streamSessionEvents(
    target.sessionId,
    undefined,
    { onEnvelope: vi.fn(), onServerError: error },
    new AbortController().signal
  );
  expect(error).toHaveBeenCalledWith('SESSION_REVOKED');
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[1]).toMatchObject({
    targetDeviceId: target.deviceId,
    path: `/api/v1/sessions/${target.sessionId}/events`
  });
});
it('delivers authorized live text and reasoning separately from durable events', async () => {
  const abort = new AbortController();
  const frame = {
    sessionId: target.sessionId,
    runId: target.grantId,
    itemId: 'message',
    attemptId: 'attempt',
    streamEpoch: 'epoch',
    chunkIndex: 0,
    delta: '实时片段'
  };
  command.mockResolvedValueOnce({
    status: 200,
    body: {
      events: [],
      cursor: 'cursor-1',
      resyncRequired: false,
      policyRevision: 1,
      previews: [
        { seq: 1, frame: { ...frame, contentKind: 'reasoning' } },
        { seq: 2, frame: { ...frame, contentKind: 'text', chunkIndex: 1 } }
      ],
      nextPreviewSeq: 2,
      previewPending: false,
      previewsTruncated: false
    }
  });
  const envelopes: { kind: string }[] = [];
  await createRemoteSessionApi(target).streamSessionEvents(
    target.sessionId,
    undefined,
    {
      onEnvelope(envelope) {
        envelopes.push(envelope);
        if (envelopes.length === 3) abort.abort();
      }
    },
    abort.signal
  );
  expect(envelopes.map((e) => e.kind)).toEqual(['events', 'preview', 'preview']);
  expect(command.mock.calls[0]?.[1].query).toEqual({ from: 'head', previewSeq: '0' });
});
it('keeps sustained preview polling below the peer request budget', async () => {
  vi.useFakeTimers();
  const abort = new AbortController();
  try {
    command.mockResolvedValue({
      status: 200,
      body: {
        events: [],
        cursor: 'cursor-1',
        resyncRequired: false,
        policyRevision: 1,
        previews: [],
        nextPreviewSeq: 0,
        previewPending: true,
        previewsTruncated: false
      }
    });
    const running = createRemoteSessionApi(target).streamSessionEvents(
      target.sessionId,
      undefined,
      { onEnvelope: vi.fn() },
      abort.signal
    );
    await vi.advanceTimersByTimeAsync(60_000);
    abort.abort();
    await running;
    // Leaves at least half of 180 requests/minute for snapshots and actions.
    expect(command.mock.calls.length).toBeGreaterThan(60);
    expect(command.mock.calls.length).toBeLessThanOrEqual(90);
  } finally {
    abort.abort();
    vi.useRealTimers();
  }
});
it('keeps drafts scoped to the exact device grant and refuses persistent approvals', async () => {
  expect(remoteSessionKey(target)).not.toBe(
    remoteSessionKey({ ...target, deviceId: '019a1234-0000-7000-8000-000000000005' })
  );
  expect(remoteSessionKey(target)).not.toBe(
    remoteSessionKey({ ...target, grantId: '019a1234-0000-7000-8000-000000000006' })
  );
  const api = createRemoteSessionApi(target);
  await expect(
    api.decideRunApproval('run', 'call', { requestDigest: 'digest', decision: 'remember' })
  ).rejects.toMatchObject({ status: 403 });
  expect(command).not.toHaveBeenCalled();
});

it('answers questions through the exact remote session and keeps resource owners authoritative', async () => {
  command.mockResolvedValue({
    status: 200,
    body: { outcome: 'answered', questionId: 'question', followUpInputId: null }
  });
  const api = createRemoteSessionApi(target);
  await api.answerSessionQuestion(target.sessionId, 'question', { answer: 'yes', followUp: false });
  expect(command.mock.calls[0]?.[1]).toMatchObject({
    targetDeviceId: target.deviceId,
    grantId: target.grantId,
    sessionId: target.sessionId,
    path: `/api/v1/genui/sessions/${target.sessionId}/questions/question/answers`,
    body: { answer: 'yes', followUp: false }
  });
  await api.answerSessionQuestions(target.sessionId, [{ questionId: 'question', answer: 'yes' }]);
  expect(command.mock.calls[1]?.[1]).toMatchObject({
    path: `/api/v1/genui/sessions/${target.sessionId}/questions/answers`,
    body: { answers: [{ questionId: 'question', answer: 'yes' }] }
  });
});

it('refuses remote connection choices without falling back to the local authority', async () => {
  const api = createRemoteSessionApi(target);
  await expect(api.getSessionConnectionRequests(target.sessionId)).rejects.toMatchObject({
    status: 403
  });
  await expect(
    api.respondConnectionRequest('run', 'request', {
      requestDigest: 'sha256:' + 'a'.repeat(64),
      expectedRevision: 1,
      response: { kind: 'dismissed' }
    })
  ).rejects.toMatchObject({ status: 403 });
  expect(command).not.toHaveBeenCalled();
});
