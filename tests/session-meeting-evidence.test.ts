import { expect, it, vi } from 'vitest';
import type { RunRecord } from '@keeco/agent-runtime';
import type { CapabilityPermissions } from '../packages/execution-plane/src/capability-permissions.js';
import { createSessionMeetingEvidenceReader } from '../packages/execution-plane/src/session-meeting-evidence.js';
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
