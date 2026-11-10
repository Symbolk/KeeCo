import { Context } from '@keeco/cordis';
import { describe, expect, it } from 'vitest';
import { agentContextPlugin } from '@keeco/agent-context';
import {
  sessionContextTranscript,
  historyContentDigest,
  createContextPackManifest,
  assertContextPackInput,
  referenceRequestFacts,
  renderHistoricalToolFact,
  type AgentContextAssemblyRequest
} from '@keeco/agent-runtime';
import {
  officeHistoryFactsStrategy,
  officeHistoryStrategy,
  officeHistoryFact,
  NativeAgentTools
} from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture(large = true) {
  const f = await evidenceFixture(large ? 'exact original payload 😀\n'.repeat(1500) : 'small');
  const ctx = new Context();
  const fiber = ctx.plugin(agentContextPlugin, { strategy: 'office-history-v2' });
  await fiber;
  ctx.agentContext.addStrategy(officeHistoryFactsStrategy({ getRun: async () => f.run }, f.reader));
  const native = new NativeAgentTools({ store: { getRun: async () => f.run } as never });
  const spec = native.describeCapability('session.evidence.read')!;
  const request: AgentContextAssemblyRequest = {
    runId: f.run.id,
    iteration: 1,
    sessionId: 'session',
    scope: { tenantId: 'tenant', workspaceId: 'workspace' },
    principal: f.run.input.principal!,
    transcript: [
      ...sessionContextTranscript([f.section]),
      { role: 'user', content: 'Continue, preserve my constraints' }
    ],
    historicalEvidence: [f.evidence],
    tools: [{ id: spec.id, inputSchema: spec.inputSchema!, description: spec.description! }]
  };
  return {
    ...f,
    ctx,
    fiber,
    native,
    request,
    close: async () => {
      await native.close();
      await fiber.dispose();
    }
  };
}

describe('Office historical facts with argument readback', () => {
  it('replaces an exact settled pair with labelled data, retaining result facts and exact readback', async () => {
    const f = await fixture();
    try {
      const before = structuredClone(f.request);
      const output = await f.ctx.agentContext.assemble(f.request);
      expect(f.request).toEqual(before);
      expect(output.transcript).toHaveLength(2);
      expect(output.transcript[1]).toEqual(before.transcript[2]);
      expect(output.transcript[0]!.role).toBe('assistant');
      expect(output.transcript[0]).not.toHaveProperty('toolCalls');
      expect(output.transcript.some((item) => item.role === 'tool')).toBe(false);
      expect(output.historyAdoption!.entries[0]!.projection).toBe('historical-fact');
      const fact = JSON.parse(officeHistoryFact(f.evidence)!);
      expect(output.transcript[0]!.content).toBe(
        renderHistoricalToolFact(f.evidence.toolCallId, f.evidence.reference, JSON.stringify(fact))
      );
      expect(fact.receipt).toMatchObject({
        outcome: 'succeeded',
        result: {
          documentId: 'document',
          version: 2,
          metadata: { warning: 'verify layout', changedBlocks: ['p1'] }
        }
      });
      expect(fact.invocationSummary.retainedParameters).toMatchObject({
        documentId: 'document',
        baseVersion: 1
      });
      expect(fact.invocationSummary.retainedParameters).not.toHaveProperty('commands');
      expect(fact.invocationSummary.omittedParameter.commandTypes).toEqual(['setTextBody']);
      const read = fact.invocationSummary.readOriginalArguments;
      const source = await f.reader.read(f.run, read.reference, read.digest);
      expect(read.contentDigest).toBe(historyContentDigest(source.arguments));
      expect(source.arguments).toBe(f.evidence.arguments);
      expect(output.transcript[0]!.content).not.toContain('exact original payload');
      const pack = createContextPackManifest(
        { transcript: output.transcript, tools: f.request.tools! },
        { strategyVersion: output.strategyVersion, historyAdoption: output.historyAdoption! }
      );
      expect(() =>
        assertContextPackInput(
          { transcript: output.transcript, tools: f.request.tools! },
          JSON.parse(JSON.stringify(pack))
        )
      ).not.toThrow();
      await f.ctx.agentContext.validateHistory(
        referenceRequestFacts(f.request),
        output.historyAdoption!
      );
      f.authorizeSource.mockResolvedValue(false);
      await expect(
        f.ctx.agentContext.validateHistory(
          referenceRequestFacts(f.request),
          output.historyAdoption!
        )
      ).rejects.toThrow('source_denied');
      await expect(f.reader.read(f.run, read.reference, read.digest)).rejects.toThrow(
        'source_denied'
      );
    } finally {
      await f.close();
    }
  });

  it.each([
    'small',
    'legacy-read-schema',
    'multi-call',
    'assistant-text',
    'separated-pair'
  ] as const)('retains invocation bytes when fact projection is unsuitable: %s', async (mode) => {
    const f = await fixture(mode !== 'small');
    try {
      if (mode === 'legacy-read-schema')
        f.request.tools = [{ id: 'session.evidence.read', inputSchema: { type: 'object' } }];
      const transcript = [...f.request.transcript];
      if (mode === 'assistant-text') transcript[0]!.content = 'Keep this literal explanation';
      if (mode === 'separated-pair')
        transcript.splice(1, 0, { role: 'assistant', content: 'Unrelated context' });
      if (mode === 'multi-call') {
        transcript[0]!.toolCalls!.push({ id: 'other', name: 'other', arguments: '{"keep":true}' });
        transcript.splice(2, 0, {
          role: 'tool',
          toolCallId: 'other',
          toolName: 'other',
          content: 'other result'
        });
      }
      const output = await f.ctx.agentContext.assemble({ ...f.request, transcript });
      expect(output.transcript[0]).toEqual(transcript[0]);
      expect(output.historyAdoption?.entries[0]?.projection).toBeUndefined();
      const call = output.transcript
        .flatMap((item) => item.toolCalls ?? [])
        .find((item) => item.id === f.evidence.toolCallId);
      expect(call?.arguments).toBe(f.evidence.arguments);
    } finally {
      await f.close();
    }
  });

  it.each([
    'failed',
    'proposal',
    'unknown-operation',
    'malformed-commands',
    'unknown-wrapper'
  ] as const)('does not turn %s into a historical fact', async (mode) => {
    const f = await evidenceFixture('large'.repeat(3000));
    const invocation = JSON.parse(f.evidence.arguments),
      body = JSON.parse(f.evidence.content);
    if (mode === 'failed') body.outcome = 'failed';
    if (mode === 'proposal') body.result.proposalId = 'pending';
    if (mode === 'unknown-operation') invocation.operation = 'unknown';
    if (mode === 'malformed-commands') invocation.arguments.commands = ['opaque'];
    if (mode === 'unknown-wrapper') invocation.extraInstruction = 'keep';
    expect(
      officeHistoryFact({
        ...f.evidence,
        arguments: JSON.stringify(invocation),
        content: JSON.stringify(body)
      })
    ).toBeNull();
  });

  it('keeps unknown receipt fields and unrelated parameters while referencing a compose plan', async () => {
    const f = await evidenceFixture();
    const invocation = JSON.parse(f.evidence.arguments),
      body = JSON.parse(f.evidence.content);
    invocation.operation = 'compose';
    delete invocation.arguments.commands;
    invocation.arguments.plan = { blocks: [{ text: 'large'.repeat(1000) }] };
    invocation.arguments.customConstraint = 'keep me';
    body.result.extra = { warning: 'unknown field retained' };
    const fact = JSON.parse(
      officeHistoryFact({
        ...f.evidence,
        arguments: JSON.stringify(invocation),
        content: JSON.stringify(body)
      })!
    );
    expect(fact.invocationSummary.retainedParameters.customConstraint).toBe('keep me');
    expect(fact.receipt.result.extra).toEqual(body.result.extra);
    expect(fact.invocationSummary.omittedParameter.path).toBe('arguments.plan');
  });

  it('selects fewer UTF-8 input bytes than the receipt-only view and binds absence of the old pair', async () => {
    const f = await fixture();
    try {
      const output = await f.ctx.agentContext.assemble(f.request);
      const patches = await officeHistoryStrategy({ getRun: async () => f.run }, f.reader).project(
        f.request
      );
      const receiptOnly = structuredClone(f.request.transcript);
      receiptOnly[1]!.content = patches[0]!.content;
      expect(Buffer.byteLength(JSON.stringify(output.transcript))).toBeLessThan(
        Buffer.byteLength(JSON.stringify(receiptOnly))
      );
      const options = {
        strategyVersion: output.strategyVersion,
        historyAdoption: output.historyAdoption!
      };
      expect(() =>
        createContextPackManifest(
          { transcript: [...output.transcript, f.request.transcript[0]!], tools: f.request.tools! },
          options
        )
      ).toThrow('context_history_projection_mismatch');
      expect(() =>
        createContextPackManifest(
          { transcript: [...output.transcript, output.transcript[0]!], tools: f.request.tools! },
          options
        )
      ).toThrow('context_history_projection_mismatch');
      const mutated = structuredClone(output.transcript);
      mutated[0]!.content += 'changed';
      expect(() =>
        createContextPackManifest({ transcript: mutated, tools: f.request.tools! }, options)
      ).toThrow('context_history_projection_mismatch');
    } finally {
      await f.close();
    }
  });
});
