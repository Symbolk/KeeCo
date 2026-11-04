import { expect, it, vi } from 'vitest';
import type { RunRecord } from '@keeco/agent-runtime';
import type { CapabilityPermissions } from '../packages/execution-plane/src/capability-permissions.js';
import {
  createSessionMeetingEvidenceReader,
  createSessionMeetingTaskTools
} from '../packages/execution-plane/src/session-meeting-evidence.js';
import { authorizeSessionMeetingReceipt } from '../packages/execution-plane/src/session-meeting-evidence.js';

it('binds the current session to the resolved account and refuses revocation during the read', async () => {
  const permissions = {
    assertCall: vi.fn(async () => ({ scope: { kind: 'call' } })),
    identity: vi.fn(async () => ({ accountId: 'authoritative-account' }))
  };
  const read = vi.fn(async () => ({ meetingId: null }));
  const reader = createSessionMeetingEvidenceReader(
    permissions as unknown as CapabilityPermissions,
    read as never
  );
  const run = {
    input: {
      principal: { tenantId: 'tenant', subject: { kind: 'user', id: 'member' } },
      sessionContext: { sessionId: 'current-session' }
    }
  } as RunRecord;
  await reader(run, {}, undefined, 'call');
  expect(read).toHaveBeenCalledWith(
    { accountId: 'authoritative-account', tenantId: 'tenant', userId: 'member' },
    'current-session',
    {}
  );
  expect(permissions.assertCall).toHaveBeenCalledTimes(2);
  permissions.assertCall
    .mockResolvedValueOnce({ scope: { kind: 'call' } })
    .mockRejectedValueOnce(new Error('revoked'));
  await expect(reader(run, { after: 40, through: 85 }, undefined, 'next')).rejects.toThrow(
    'revoked'
  );
  permissions.identity
    .mockResolvedValueOnce({ accountId: 'authoritative-account' })
    .mockResolvedValueOnce({ accountId: 'changed-account' });
  await expect(reader(run, {})).rejects.toThrow('authority_changed');
  const withoutSession = { ...run, input: { ...run.input } };
  delete withoutSession.input.sessionContext;
  await expect(reader(withoutSession, {})).rejects.toThrow('authority_required');
});

it('rechecks source authority for receipt replay and refuses changed draft evidence', async () => {
  const page = {
    meetingId: 'meeting',
    section: 'transcript',
    items: [{ position: 1, text: '原文' }],
    captureIssues: [] as Array<{ captureId: string; atMs: number; reason: string }>,
    revision: 1
  };
  const read = vi.fn(async () => page);
  const evidence = {
    callId: 'read-call',
    tool: 'session.meeting.read',
    arguments: { encoding: 'stored-json' as const, content: '{}' },
    result: { encoding: 'stored-json' as const, content: JSON.stringify(page) }
  };
  await authorizeSessionMeetingReceipt(read as never, {} as RunRecord, evidence);
  read.mockResolvedValueOnce({
    ...page,
    captureIssues: [{ captureId: 'capture', atMs: 1000, reason: 'speech' }]
  });
  await expect(
    authorizeSessionMeetingReceipt(read as never, {} as RunRecord, evidence)
  ).rejects.toThrow('source_changed');
  read.mockRejectedValueOnce(new Error('permission revoked'));
  await expect(
    authorizeSessionMeetingReceipt(read as never, {} as RunRecord, evidence)
  ).rejects.toThrow('permission revoked');
  read.mockResolvedValueOnce({ ...page, items: [{ position: 1, text: '不同内容' }] });
  await expect(
    authorizeSessionMeetingReceipt(read as never, {} as RunRecord, evidence)
  ).rejects.toThrow('source_changed');
  read.mockResolvedValueOnce({ ...page, section: 'actions', revision: 2 });
  const draft = {
    ...evidence,
    result: { ...evidence.result, content: JSON.stringify({ ...page, section: 'actions' }) }
  };
  await expect(
    authorizeSessionMeetingReceipt(read as never, {} as RunRecord, draft)
  ).rejects.toThrow('source_changed');
});

it('meeting task tools bind the current run and recheck authority while waiting', async () => {
  const permissions = {
    assertCall: vi.fn(async () => undefined),
    identity: vi.fn(async () => ({ accountId: 'owner' }))
  };
  const next = vi.fn(
    async (
      _actor: unknown,
      _sessionId: string,
      _after: number,
      _signal: AbortSignal,
      revalidate: () => Promise<void>
    ) => {
      await revalidate();
      return { items: [] };
    }
  );
  const update = vi.fn(async () => ({ revision: 1, through: 1, final: false }));
  const tools = createSessionMeetingTaskTools(
    permissions as unknown as CapabilityPermissions,
    () => ({ next: next as never, update })
  );
  const run = {
    id: 'run',
    input: {
      principal: { tenantId: 'tenant', subject: { kind: 'user', id: 'member' } },
      sessionContext: { sessionId: 'session' }
    },
    binding: { model: { identifier: 'bound-model' } }
  } as RunRecord;
  const signal = new AbortController().signal;
  await tools.next(run, 0, signal, 'next-call');
  expect(next.mock.calls[0]?.[0]).toEqual({
    accountId: 'owner',
    tenantId: 'tenant',
    userId: 'member'
  });
  expect(next.mock.calls[0]?.[1]).toBe('session');
  permissions.identity
    .mockResolvedValueOnce({ accountId: 'owner' })
    .mockResolvedValueOnce({ accountId: 'revoked' });
  await expect(tools.next(run, 0, signal, 'next-call')).rejects.toThrow('authority_changed');
  const input = {
    expectedRevision: 0,
    through: 1,
    digest: { notes: [], overview: [], decisions: [], actions: [], questions: [] }
  };
  await tools.update(run, input, signal, 'update-call');
  expect(update).toHaveBeenCalledWith(
    { accountId: 'owner', tenantId: 'tenant', userId: 'member' },
    'session',
    input,
    expect.objectContaining({
      runId: 'run',
      callId: 'update-call',
      modelId: 'bound-model',
      revalidate: expect.any(Function)
    })
  );
  permissions.assertCall.mockRejectedValueOnce(new Error('denied'));
  await expect(tools.update(run, input, signal, 'denied-call')).rejects.toThrow('denied');
  expect(update).toHaveBeenCalledTimes(1);
});

it('carries current native update revalidation to the original domain commit boundary', async () => {
  let revoked = false;
  const permissions = {
    assertCall: async () => {
      if (revoked) throw new Error('revoked-at-commit');
    },
    identity: async () => ({ accountId: 'original-owner' })
  } as unknown as CapabilityPermissions;
  const run = {
    id: 'original-run',
    input: {
      principal: { tenantId: 'tenant', subject: { kind: 'user', id: 'member' } },
      sessionContext: { sessionId: 'session' }
    }
  } as RunRecord;
  let committed = false;
  const tools = createSessionMeetingTaskTools(permissions, () => ({
    next: async () => {
      throw new Error('unexpected-next');
    },
    update: async (_actor, _session, _input, execution) => {
      revoked = true;
      await execution.revalidate?.();
      committed = true;
      return { revision: 1, through: 1, final: false };
    }
  }));
  await expect(
    tools.update(
      run,
      {
        expectedRevision: 0,
        through: 1,
        digest: { notes: [], overview: [], decisions: [], actions: [], questions: [] }
      },
      new AbortController().signal,
      'call'
    )
  ).rejects.toThrow('revoked-at-commit');
  expect(committed).toBe(false);
});
