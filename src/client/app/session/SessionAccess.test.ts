import { beforeEach, expect, it, vi } from 'vitest';
const command = vi.hoisted(() => vi.fn());
vi.mock('../../shared/api', async () => ({
  ...await vi.importActual<typeof import('../../shared/api')>('../../shared/api'),
  apiCommand: command
}));
import { ApiError } from '../../shared/api';
import { createRemoteSessionApi, remoteSessionKey, type RemoteSessionTarget } from './SessionAccess';

// Backend-issued fixture identities; the UI never allocates entity IDs.
const target: RemoteSessionTarget = {
  deviceId: '019a1234-0000-7000-8000-000000000001',
  pairingId: '019a1234-0000-7000-8000-000000000002',
  grantId: '019a1234-0000-7000-8000-000000000003',
  sessionId: '019a1234-0000-7000-8000-000000000004'
};
beforeEach(() => { command.mockReset(); });
it('keeps original drafts and receipts bound to the explicit device and grant', async () => {
  const api = createRemoteSessionApi(target);
  command.mockResolvedValueOnce({ status: 201, body: { submissionToken: 'original-token' } });
  expect(await api.createSessionDraft()).toEqual({ submissionToken: 'original-token' });
  expect(command).toHaveBeenLastCalledWith('/api/v1/connectors/devices/lan/sessions-request', expect.objectContaining({
    version: 1, targetDeviceId: target.deviceId, pairingId: target.pairingId,
    grantId: target.grantId, sessionId: target.sessionId, method: 'POST', path: '/api/v1/session-drafts'
  }), expect.anything());
  command.mockResolvedValueOnce({ status: 403, body: { error: { code: 'peer_resource_denied', message: '授权已撤销' } } });
  await expect(api.getSessionSubmissionStatus('original-token')).rejects.toMatchObject({ status: 403 });
  expect(command.mock.calls[1]?.[1]).toMatchObject({ targetDeviceId: target.deviceId, grantId: target.grantId, path: '/api/v1/session-submissions/original-token' });
});
it('stops remote event reads on revocation and never falls back to local resources', async () => {
  const api = createRemoteSessionApi(target);
  command.mockRejectedValue(new ApiError(403, '授权已撤销'));
  const error = vi.fn();
  await api.streamSessionEvents(target.sessionId, undefined, { onEnvelope: vi.fn(), onServerError: error }, new AbortController().signal);
  expect(error).toHaveBeenCalledWith('SESSION_REVOKED');
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[1]).toMatchObject({ targetDeviceId: target.deviceId, path: `/api/v1/sessions/${target.sessionId}/events` });
});
it('does not share drafts across devices or send persistent approval grants', async () => {
  expect(remoteSessionKey(target)).not.toBe(remoteSessionKey({ ...target, deviceId: '019a1234-0000-7000-8000-000000000005' }));
  const api = createRemoteSessionApi(target);
  await expect(api.decideRunApproval('run', 'call', { requestDigest: 'digest', decision: 'remember' })).rejects.toMatchObject({ status: 403 });
  expect(command).not.toHaveBeenCalled();
});

it('answers questions through the exact remote session and keeps resource owners authoritative', async () => {
  command.mockResolvedValue({ status: 200, body: { outcome: 'answered', questionId: 'question', followUpInputId: null } });
  const api = createRemoteSessionApi(target);
  await api.answerSessionQuestion(target.sessionId, 'question', { answer: 'yes', followUp: false });
  expect(command.mock.calls[0]?.[1]).toMatchObject({ targetDeviceId: target.deviceId, grantId: target.grantId, sessionId: target.sessionId,
    path: `/api/v1/genui/sessions/${target.sessionId}/questions/question/answers`, body: { answer: 'yes', followUp: false } });
  await api.answerSessionQuestions(target.sessionId, [{ questionId: 'question', answer: 'yes' }]);
  expect(command.mock.calls[1]?.[1]).toMatchObject({ path: `/api/v1/genui/sessions/${target.sessionId}/questions/answers`, body: { answers: [{ questionId: 'question', answer: 'yes' }] } });
});
