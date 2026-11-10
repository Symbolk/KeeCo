import { Context } from '@keeco/cordis';
import { afterEach, expect, it, vi } from 'vitest';
import {
  AgentContextService,
  agentContextConfigSchema,
  workingSetStrategy,
  type AgentContextStrategy
} from '@keeco/agent-context';
import {
  historyContentDigest,
  historyEvidenceDigest,
  referenceRequestFacts,
  createContextPackManifest,
  assertContextPackInput,
  type AgentContextAssemblyRequest,
  type SessionToolEvidence
} from '@keeco/agent-protocol';

const composers: AgentContextService[] = [];
afterEach(() => {
  for (const composer of composers.splice(0)) composer.release();
});
function fixture(strategy = 'working-set-v1', recentExchanges = 2) {
  const request: AgentContextAssemblyRequest = {
    runId: 'current',
    iteration: 6,
    transcript: [{ role: 'user', content: 'ORIGINAL_GOAL {{literal}}' }],
    tools: [{ id: 'read.evidence', inputSchema: { type: 'object' } }],
    skills: [{ revisionId: '1', text: 'TRUSTED_SKILL' }]
  };
  const transcript = [...request.transcript];
  const evidence: SessionToolEvidence[] = [];
  for (let index = 0; index < 6; index++) {
    const toolCallId = `call-${index}`;
    const tool = index === 3 ? 'unknown' : index % 2 ? 'beta' : 'alpha';
    const content = `SOURCE_${index}`.repeat(1000);
    const arguments_ = JSON.stringify({ text: `ORIGINAL_ARGUMENTS_${index}`.repeat(1000) });
    evidence.push({
      reference: `ref-${index}`,
      runId: 'previous',
      callId: toolCallId,
      toolCallId,
      tool,
      arguments: arguments_,
      content,
      digest: historyContentDigest(content)
    });
    transcript.push(
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: toolCallId, name: tool, arguments: arguments_ }]
      },
      { role: 'tool', toolCallId, toolName: tool, content }
    );
    if (index === 1) transcript.push({ role: 'user', content: 'USER_CORRECTION_DO_NOT_REPEAT' });
  }
  transcript.push({
    role: 'assistant',
    content: 'Assistant observation must not become verified fact'
  });
  request.transcript = transcript;
  request.historicalEvidence = evidence;
  let allowed = true;
  const sources = ['alpha', 'beta'].map((id): AgentContextStrategy => ({
    id,
    version: '1',
    requiredTools: ['read.evidence'],
    project: vi.fn(async () =>
      evidence
        .filter((entry) => entry.tool === id)
        .map((entry) => ({
          toolCallId: entry.toolCallId,
          expectedContent: entry.content,
          content: JSON.stringify({
            outcome: 'succeeded',
            reference: entry.reference,
            digest: entry.digest
          }),
          projection: 'historical-fact' as const
        }))
    ),
    validate: vi.fn(async (_request, adoption) => {
      if (!allowed) throw new Error('source_revoked');
      expect(adoption.strategy).toEqual({ id, version: '1' });
      for (const entry of adoption.entries) {
        const original = evidence.find((item) => item.reference === entry.reference)!;
        expect(original.tool).toBe(id);
        expect(entry.sourcePolicy).toBeUndefined();
        expect(entry.sourceDigest).toBe(historyEvidenceDigest(original));
      }
    })
  }));
  const composer = new AgentContextService(
    new Context(),
    agentContextConfigSchema.parse({ strategy })
  );
  composers.push(composer);
  const policy = workingSetStrategy(sources, { recentExchanges });
  composer.addStrategy(policy);
  return {
    composer,
    policy,
    sources,
    request,
    evidence,
    revoke: () => {
      allowed = false;
    }
  };
}

it('selects authorized older views across domains, preserving every user message and recent/unknown exchange', async () => {
  const h = fixture();
  const original = structuredClone(h.request);
  const result = await h.composer.assemble(h.request);
  expect(h.request).toEqual(original);
  expect(result.compactedEntryCount).toBe(3);
  expect(result.transcript.filter((entry) => entry.role === 'user')).toEqual(
    original.transcript.filter((entry) => entry.role === 'user')
  );
  expect(result.instructions).toEqual(['TRUSTED_SKILL']);
  expect(result.transcript.slice(-7)).toEqual(original.transcript.slice(-7));
  expect(result.historyAdoption?.entries.map((entry) => entry.sourcePolicy)).toEqual([
    { id: 'alpha', version: '1' },
    { id: 'alpha', version: '1' },
    { id: 'beta', version: '1' }
  ]);
  const pack = createContextPackManifest(
    { ...result, tools: h.request.tools! },
    {
      strategyVersion: result.strategyVersion,
      historyAdoption: result.historyAdoption!
    }
  );
  assertContextPackInput({ ...result, tools: h.request.tools! }, pack);
  await h.composer.validateHistory(referenceRequestFacts(h.request), result.historyAdoption!);
  for (const adopted of result.historyAdoption!.entries)
    expect(
      historyContentDigest(
        h.evidence.find((entry) => entry.reference === adopted.reference)!.content
      )
    ).toBe(adopted.digest);
  h.revoke();
  await expect(
    h.composer.validateHistory(referenceRequestFacts(h.request), result.historyAdoption!)
  ).rejects.toThrow('source_revoked');
});

it.each(['pending', 'duplicate', 'interleaved', 'missing-tool'] as const)(
  'retains the full input when %s prevents a safe boundary or usable readback',
  async (kind) => {
    const h = fixture();
    const transcript = structuredClone([...h.request.transcript]);
    if (kind === 'pending') transcript.splice(transcript.length - 2, 1);
    if (kind === 'duplicate') transcript[1]!.toolCalls![0]!.id = 'call-1';
    if (kind === 'interleaved')
      transcript.splice(2, 0, { role: 'user', content: 'new requirement' });
    if (kind === 'missing-tool') h.request.tools = [];
    h.request.transcript = transcript;
    const result = await h.composer.assemble(h.request);
    expect(result.transcript).toEqual(transcript);
    expect(result.historyAdoption).toBeUndefined();
    if (kind !== 'missing-tool') expect(h.sources[0]!.project).not.toHaveBeenCalled();
  }
);

it('keeps originals under the explicit exact-reading policy and versions changed windows', async () => {
  const exact = fixture('original-first-v1');
  const original = await exact.composer.assemble(exact.request);
  expect(original.transcript).toEqual(exact.request.transcript);
  expect(original.historyAdoption).toBeUndefined();
  expect(exact.sources[0]!.project).not.toHaveBeenCalled();
  const wider = fixture('working-set-v1', 4);
  const result = await wider.composer.assemble(wider.request);
  expect(result.compactedEntryCount).toBe(2);
  expect(result.strategyVersion).toBe('working-set-v1/recent-4');
});

it.each(['missing', 'version', 'unknown'] as const)(
  'rejects %s projection ownership on replay',
  async (kind) => {
    const h = fixture();
    const result = await h.composer.assemble(h.request);
    const adoption = structuredClone(result.historyAdoption!);
    const entries = adoption.entries.map((entry, index) =>
      index
        ? entry
        : {
            ...entry,
            sourcePolicy:
              kind === 'missing'
                ? undefined
                : {
                    id: kind === 'unknown' ? 'other' : 'alpha',
                    version: kind === 'version' ? '2' : '1'
                  }
          }
    );
    await expect(
      h.policy.validate!(referenceRequestFacts(h.request), {
        ...adoption,
        entries
      } as typeof adoption)
    ).rejects.toThrow('working_set_source_unavailable');
  }
);

it('rejects competing source owners and changed adapters, and propagates source failure', async () => {
  const h = fixture();
  const competing = workingSetStrategy([h.sources[0]!, { ...h.sources[0]!, id: 'competitor' }]);
  await expect(competing.project(h.request)).rejects.toThrow('working_set_source_ambiguous');
  const broken = workingSetStrategy([
    {
      id: 'broken',
      version: '1',
      project: async () => {
        throw new Error('source_unavailable');
      },
      validate: async () => {}
    }
  ]);
  await expect(broken.project(h.request)).rejects.toThrow('source_unavailable');
  Object.assign(h.sources[0]!, { version: '2' });
  await expect(h.policy.project(h.request)).rejects.toThrow('working_set_source_changed');
});

it('retains a source when its fact view is larger, and validates window configuration', async () => {
  const h = fixture();
  const source = {
    ...h.sources[0]!,
    project: async () => [
      {
        toolCallId: 'call-0',
        expectedContent: h.evidence[0]!.content,
        content: 'larger'.repeat(100000)
      }
    ]
  };
  expect(await workingSetStrategy([source]).project(h.request)).toEqual([]);
  for (const recentExchanges of [0, -1, NaN, 1.5])
    expect(() => workingSetStrategy([], { recentExchanges })).toThrow('working_set_window_invalid');
});
