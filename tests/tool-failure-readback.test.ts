import { expect, it, vi } from 'vitest';
import { historyContentDigest, type RunToolEvidence } from '@keeco/agent-runtime';
import { agentRuntimeTools, goalCompletionEvidence } from '@keeco/plugins/sessions';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture() {
  const { run } = await evidenceFixture();
  const failure: RunToolEvidence = {
    callId: 'tool:failure',
    tool: 'project.process.run',
    arguments: { content: '{"command":"node --test"}', encoding: 'stored-json' },
    result: { content: 'Error: failure\n字😀\r\n'.repeat(2000), encoding: 'text' }
  };
  const readNativeToolFailure = vi.fn(
    async (runId: string, id: string): Promise<RunToolEvidence | null> =>
      runId === run.id && ['failure', failure.callId].includes(id) ? structuredClone(failure) : null
  );
  const store = {
    listCalls: vi.fn(async () => []),
    readToolEvidence: vi.fn(async () => null),
    readNativeToolFailure
  };
  const tool = agentRuntimeTools({ store, catalog: { describeCapability: () => null } }).find(
    (tool) => tool.id === 'agent.result'
  )!;
  const read = (input: Record<string, unknown>, signal?: AbortSignal) =>
    tool.run(tool.schema.parse(input), run, signal);
  return { run, failure, store, tool, read };
}

it('pages exact native failure text without converting it into successful evidence', async () => {
  const f = await fixture();
  const first = await f.read({ part: 'failure', callId: 'failure', maxCharacters: 13 });
  expect(first).toMatchObject({
    callId: 'tool:failure',
    part: 'failure',
    outcome: 'failed',
    content: f.failure.result.content.slice(0, 13),
    nextOffset: 13,
    contentDigest: historyContentDigest(f.failure.result.content)
  });
  const last = await f.read({
    part: 'failure',
    callId: first.callId,
    offset: first.nextOffset,
    maxCharacters: first.totalCharacters,
    expectedDigest: first.contentDigest
  });
  expect(String(first.content) + String(last.content)).toBe(f.failure.result.content);
  expect(last.nextOffset).toBeNull();
  await expect(f.read({ callId: 'failure' })).rejects.toThrow('tool_result_not_found');
  await expect(f.read({ callId: 'failure', part: 'arguments' })).rejects.toThrow(
    'tool_result_not_found'
  );
  await expect(f.read({ callId: 'missing', part: 'failure' })).rejects.toThrow(
    'tool_result_not_found'
  );
  expect(f.store.listCalls).not.toHaveBeenCalled();
  await expect(
    goalCompletionEvidence(
      {
        objective: 'Fix the failure',
        summary: 'done',
        criteria: [{ requirement: 'Passing tests', callIds: [f.failure.callId] }]
      },
      f.store.readToolEvidence
    )
  ).rejects.toThrow('goal_completion_evidence_required');
  await expect(
    goalCompletionEvidence(
      {
        objective: 'Fix the failure',
        summary: 'done',
        criteria: [{ requirement: 'Passing tests', callIds: ['page'] }]
      },
      async () => ({
        callId: 'page',
        tool: 'agent.result',
        arguments: null,
        result: { content: JSON.stringify(first), encoding: 'stored-json' }
      })
    )
  ).rejects.toThrow('goal_completion_evidence_required');
  await expect(
    f.read({ callId: 'failure', part: 'failure', expectedDigest: `sha256:${'0'.repeat(64)}` })
  ).rejects.toThrow('tool_evidence_digest_mismatch');
});

it.each([
  'memory.read',
  'office.use',
  'meeting.transcript.read',
  'session.meeting.read',
  'agent.result',
  'session.evidence.read'
])('does not use failure history to bypass the %s owner', async (tool) => {
  const f = await fixture();
  f.failure = { ...f.failure, tool };
  f.store.readNativeToolFailure.mockResolvedValue(f.failure);
  await expect(f.read({ callId: 'failure', part: 'failure' })).rejects.toThrow(
    'tool_failure_readback_unsupported'
  );
});

it('rejects changed receipts, cancellation and another run', async () => {
  const f = await fixture();
  const input = f.tool.schema.parse({ callId: 'failure', part: 'failure' });
  await expect(f.tool.run(input, { ...f.run, id: 'another-run' })).rejects.toThrow(
    'tool_result_not_found'
  );
  f.store.readNativeToolFailure.mockResolvedValueOnce(f.failure).mockResolvedValueOnce(null);
  await expect(f.read(input)).rejects.toThrow('tool_evidence_changed_or_unavailable');
  const controller = new AbortController();
  f.store.readNativeToolFailure.mockImplementationOnce(async () => {
    controller.abort(new Error('canceled'));
    return f.failure;
  });
  await expect(f.read(input, controller.signal)).rejects.toThrow('canceled');
});
