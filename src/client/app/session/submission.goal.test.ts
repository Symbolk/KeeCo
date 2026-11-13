import { afterEach, expect, it, vi } from 'vitest';
import { applicationSessionSelectionFixture as applicationPin } from '@keeco/shared/test/application-fixtures';
const api = vi.hoisted(() => ({
  draft: vi.fn(),
  status: vi.fn(),
  submit: vi.fn(),
  goals: vi.fn(),
  create: vi.fn()
}));
vi.mock('./sessionApi', () => ({
  createSessionDraft: api.draft,
  getSessionSubmissionStatus: api.status,
  submitSessionInput: api.submit,
  listSessionGoals: api.goals,
  createSessionGoal: api.create
}));
import { ApiError } from '@keeco/shared/api';
import {
  sendSessionInput,
  recoverSessionSubmission,
  retryPendingSessionSubmission
} from './submission';
afterEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
});
const accepted = {
  status: 'accepted',
  sessionId: 'session',
  inputId: 'input',
  inputSeq: 1,
  disposition: 'attached',
  commandReceiptId: 'receipt',
  eventCursor: 'cursor'
};
const body = {
  text: '完成项目测试',
  kind: 'advance' as const,
  modelId: 'selected',
  applications: [applicationPin],
  skills: [{ skillId: 'skill', revisionId: 'rev' }],
  attachmentVersionIds: ['version'],
  executionOptions: { taskMode: 'execute' as const, approvalMode: 'always_ask' as const },
  goal: {
    quota: { maxWakes: 3, maxTokens: 200000, maxElapsedMs: 60_000 },
    continuationPolicy: { intervalMs: 1000 }
  }
};
function setup() {
  api.draft
    .mockResolvedValueOnce({
      submissionToken: 'context-server-issued-token',
      draftId: 'input-draft'
    })
    .mockResolvedValueOnce({ submissionToken: 'goal-server-issued-token', draftId: 'goal-draft' });
  api.submit.mockResolvedValue(accepted);
  api.status.mockResolvedValue({ status: 'accepted', sessionId: 'session', inputId: 'input' });
  api.goals.mockResolvedValue({ goals: [] });
  api.create.mockResolvedValue({ goal: { id: 'goal-draft' } });
}
it('accepts non-executing context before creating the goal with exact model, attachments and approval choices', async () => {
  setup();
  expect(await sendSessionInput('goal-launch-one', body)).toEqual(accepted);
  expect(api.submit.mock.calls[0][0]).toMatchObject({
    kind: 'context',
    submissionToken: 'context-server-issued-token'
  });
  expect(api.submit.mock.calls[0][0]).not.toHaveProperty('goal');
  expect(api.create).toHaveBeenCalledWith(
    'session',
    expect.objectContaining({
      creationToken: 'goal-server-issued-token',
      draftId: 'goal-draft',
      sourceInput: { inputId: 'input', inputSeq: 1 },
      quota: body.goal.quota,
      execution: expect.objectContaining({
        applications: [applicationPin],
        modelId: 'selected',
        attachmentVersionIds: ['version'],
        skills: body.skills,
        executionOptions: body.executionOptions
      })
    })
  );
  expect(api.submit.mock.invocationCallOrder[0]).toBeLessThan(
    api.create.mock.invocationCallOrder[0]!
  );
});
it('keeps a partially created launch pending and retries the original context and goal credentials', async () => {
  setup();
  api.create.mockRejectedValueOnce(Error('lost goal response'));
  await expect(sendSessionInput('goal-launch-retry', body)).rejects.toThrow('lost goal response');
  expect(await recoverSessionSubmission('goal-launch-retry')).toMatchObject({
    status: 'pending',
    sessionId: 'session'
  });
  await expect(sendSessionInput('goal-launch-retry', { ...body, text: 'changed' })).rejects.toThrow(
    '待确认'
  );
  await retryPendingSessionSubmission('goal-launch-retry');
  expect(api.draft).toHaveBeenCalledTimes(2);
  expect(api.submit.mock.calls[1][0]).toEqual(api.submit.mock.calls[0][0]);
  expect(api.create.mock.calls[1][1]).toEqual(api.create.mock.calls[0][1]);
});
it('recognizes a goal created before a lost response even when it is already paused', async () => {
  setup();
  api.create.mockRejectedValueOnce(Error('lost response'));
  await expect(sendSessionInput('goal-launch-confirm', body)).rejects.toThrow();
  api.goals.mockResolvedValue({ goals: [{ id: 'goal-draft', status: 'paused' }] });
  expect(await recoverSessionSubmission('goal-launch-confirm')).toMatchObject({
    status: 'accepted'
  });
  await retryPendingSessionSubmission('goal-launch-confirm');
  expect(api.create).toHaveBeenCalledTimes(1);
  expect(api.draft).toHaveBeenCalledTimes(2);
});
it('does not treat an inaccessible goal list as evidence that the accepted context is absent', async () => {
  setup();
  api.create.mockRejectedValueOnce(Error('lost response'));
  await expect(sendSessionInput('goal-launch-hidden', body)).rejects.toThrow();
  api.goals.mockRejectedValue(new ApiError(404, 'not visible'));
  await expect(recoverSessionSubmission('goal-launch-hidden')).rejects.toThrow();
  await expect(
    sendSessionInput('goal-launch-hidden', { ...body, text: 'changed' })
  ).rejects.toThrow();
  expect(api.draft).toHaveBeenCalledTimes(2);
});
it('replaces only an explicitly expired unconsumed goal credential and retains the accepted source input', async () => {
  setup();
  api.create.mockRejectedValueOnce(new ApiError(410, 'expired'));
  api.draft.mockResolvedValueOnce({
    submissionToken: 'renewed-goal-creation-token',
    draftId: 'renewed-goal'
  });
  await sendSessionInput('goal-launch-expired', body);
  expect(api.submit).toHaveBeenCalledTimes(1);
  expect(api.create.mock.calls[1][1]).toMatchObject({
    creationToken: 'renewed-goal-creation-token',
    sourceInput: { inputId: 'input', inputSeq: 1 }
  });
});
it('validates budget settings before reserving any credential or submitting context', async () => {
  setup();
  await expect(
    sendSessionInput('goal-launch-invalid', { ...body, goal: { quota: { maxWakes: 0 } } })
  ).rejects.toThrow('有效的目标预算');
  expect(api.draft).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
});

it('refuses an unsupported multi-agent goal rather than dropping the selection', async () => {
  setup();
  await expect(
    sendSessionInput('goal-multi-agent', { ...body, agents: [{ agentId: 'selected-agent' }] })
  ).rejects.toThrow('持续目标');
  expect(api.submit).not.toHaveBeenCalled();
  expect(api.create).not.toHaveBeenCalled();
});
