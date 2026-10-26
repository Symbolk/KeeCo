import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { companionTaskAllows, h2hAllows } from '@keeco/contracts';
import { agendaTools, type AgendaService } from '@keeco/plugins/builtin/meeting-agenda';
import type { RunRecord } from '@keeco/agent-runtime';
it('keeps calendar capabilities behind delegation rather than the legacy chat ceiling', () => {
  for (const tool of ['agenda.events.read', 'agenda.events.create']) {
    expect(h2hAllows(tool)).toBe(false);
    expect(companionTaskAllows(tool, [])).toBe(false);
    expect(companionTaskAllows(tool, [tool])).toBe(true);
  }
});
it('derives owner and replay key from trusted execution, rejects missing times, and honors revocation', async () => {
  const owner = newEntityId();
  const create = vi.fn(async () => ({ id: newEntityId(), title: '会议' }));
  const authorize = vi.fn(async () => owner);
  const service = { createPersonalEvent: create } as unknown as AgendaService;
  const tools = agendaTools(() => service, authorize);
  const createTool = tools.find((tool) => tool.id === 'agenda.events.create')!;
  const run = {
    id: newEntityId(),
    tenantId: newEntityId(),
    workspaceId: '',
    input: {
      principal: { subject: { kind: 'user', id: newEntityId() } },
      sessionContext: { sessionId: newEntityId() }
    }
  } as RunRecord;
  const callId = newEntityId();
  const input = {
    title: 'AOS 中层会议',
    startsAt: '2026-10-29T10:00:00+08:00',
    endsAt: '2026-10-29T11:00:00+08:00'
  };
  await expect(
    createTool.run({ title: '会议', date: '2026-10-29' }, run, undefined, { callId })
  ).rejects.toThrow();
  expect(create).not.toHaveBeenCalled();
  const receipt = await createTool.run(input, run, undefined, { callId });
  expect(create).toHaveBeenCalledWith(owner, `${run.id}:${callId}`, input);
  expect(receipt).toMatchObject({
    destination: 'KeeCo',
    invitationsSent: false,
    externalCalendarWritten: false
  });
  authorize.mockRejectedValueOnce(new Error('revoked'));
  await expect(createTool.run(input, run, undefined, { callId })).rejects.toThrow('revoked');
  expect(create).toHaveBeenCalledOnce();
});
