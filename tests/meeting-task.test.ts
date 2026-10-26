import { expect, it, vi } from 'vitest';
import { createMeetingTaskPort } from '../apps/api/src/meeting-task.js';
import type { SessionService, SessionAdmissionStore } from '@keeco/plugins/builtin/sessions';
import type { RunStore } from '@keeco/agent-runtime';

it('submits the meeting through ordinary admission and reads its real run status', async () => {
  const submissionStatus = vi.fn(async () => ({ status: 'accepted', inputId: 'accepted-input' }));
  const submit = vi.fn(async () => ({ ok: true, inputId: 'accepted-input' }));
  const getRunByIdempotency = vi.fn(async () => ({ id: 'shared-run', status: 'running' }));
  const actor = { accountId: 'account', userId: 'user', tenantId: 'tenant' };
  const inputs = vi.fn(async () => [
    { deliveryBoundary: 'tool', sessionEventSeq: undefined as number | undefined }
  ]);
  const port = createMeetingTaskPort({
    ledger: () =>
      ({
        loadRunInputs: inputs,
        loadCorrelations: async () => [
          {
            kind: 'model',
            modelInput: { entry: { phase: 'entered' }, request: { boundary: { seq: 40 } } }
          }
        ]
      }) as never,
    workspaceId: 'workspace',
    ceiling: async () => ({ tenantId: 'tenant', workspaceId: 'workspace', marker: 'trusted' }),
    service: () =>
      ({
        createDraft: async () => ({ submissionToken: 'issued-token' }),
        submit,
        submissionStatus
      }) as unknown as SessionService,
    admission: {
      getInput: async () => ({ status: 'runtime_received' }),
      listInputs: async () => [{ targetRunId: 'shared-run', status: 'runtime_received' }]
    } as unknown as SessionAdmissionStore,
    runs: () => ({ getRunByIdempotency }) as unknown as RunStore
  });
  const task = { submissionToken: await port.prepare(actor), modelId: 'chosen-model' };
  expect(await port.submit(actor, 'session', task)).toBe('accepted-input');
  expect(submit.mock.calls[0]).toEqual([
    { tenantId: 'tenant', workspaceId: 'workspace' },
    {
      type: 'human',
      id: 'user',
      authorityCeiling: { tenantId: 'tenant', workspaceId: 'workspace', marker: 'trusted' }
    },
    expect.objectContaining({
      sessionId: 'session',
      submissionToken: 'issued-token',
      kind: 'advance',
      modelId: 'chosen-model'
    })
  ]);
  expect(await port.status(actor, 'session', task)).toEqual({
    state: 'active',
    runId: 'shared-run',
    inputId: 'accepted-input'
  });
  expect(getRunByIdempotency).toHaveBeenCalledWith(
    { tenantId: 'tenant', workspaceId: 'workspace' },
    'session-input:accepted-input'
  );
  expect(
    await port.researchStatus!(actor, 'session', { ...task, basis: {} as never })
  ).toMatchObject({ state: 'running', inputId: 'accepted-input', runId: 'shared-run' });
  expect(submissionStatus).toHaveBeenLastCalledWith('tenant', 'meeting-research', 'issued-token');
  expect(await port.pendingInput!(actor, 'session', 'shared-run')).toBe(true);
  inputs.mockResolvedValue([{ deliveryBoundary: 'tool', sessionEventSeq: 42 }]);
  expect(await port.modelBoundary!('shared-run')).toBe(40);
  expect(await port.pendingInput!(actor, 'session', 'shared-run', 40)).toBe(true);
  expect(await port.pendingInput!(actor, 'session', 'shared-run', 43)).toBe(false);
  getRunByIdempotency.mockResolvedValue({ id: 'shared-run', status: 'canceled' });
  expect(await port.status(actor, 'session', task)).toMatchObject({ state: 'failed' });
});
