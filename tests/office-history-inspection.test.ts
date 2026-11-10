import { Context } from '@keeco/cordis';
import { describe, expect, it } from 'vitest';
import { AgentContextService, agentContextConfigSchema } from '@keeco/agent-context';
import {
  sessionToolEvidence,
  sessionContextTranscript,
  historyContentDigest,
  createContextPackManifest,
  assertContextPackInput
} from '@keeco/agent-runtime';
import {
  officeHistoryInspectionView,
  officeHistoryInspectionStrategy,
  officeHistoryFactsStrategy,
  officeCombinedStrategy
} from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture(native = false, pptx = false) {
  const f = await evidenceFixture();
  const metadata = pptx
    ? {
        protocolVersion: 'office.commands.v1',
        sourceDigest: 'a'.repeat(64),
        pageWidthEmu: 9144000,
        slides: [
          {
            slideId: 'slide-1',
            orderKey: 1,
            notes: 'notes'.repeat(500),
            elements: [{ elementId: 'shape-1', text: 'exact body 😀'.repeat(1000) }],
            warning: 'preserve'
          }
        ],
        unsupportedFeatures: ['keep']
      }
    : {
        text: 'exact body 😀'.repeat(1000),
        kind: 'markdown',
        partial: true,
        startCharacter: 20,
        nextCharacter: 500,
        characterCount: 10000,
        matchesTruncated: true,
        warning: 'preserve'
      };
  const result = {
    ...f.trace.result,
    format: pptx ? 'pptx' : 'markdown',
    metadata,
    next: {
      operation: 'inspect',
      input: { documentId: 'document', targetVersion: 2, sourceOffset: 500 }
    }
  };
  const trace = {
    ...f.trace,
    result: native ? { value: result, isError: false, diagnostics: { warning: 'outer' } } : result,
    invocation: {
      ...f.trace.invocation,
      arguments: JSON.stringify({
        operation: 'inspect',
        arguments: { documentId: 'document', targetVersion: 2, sourceOffset: 20 }
      })
    }
  };
  const section = {
    ...f.section,
    text: JSON.stringify({ traceReference: f.evidence.reference, trace, truncated: false })
  };
  f.run.input.sessionContext!.sections = [section];
  f.getCall.mockResolvedValue(trace);
  const evidence = sessionToolEvidence([section])[0]!;
  const request = {
    runId: f.run.id,
    iteration: 1,
    sessionId: 'session',
    scope: { tenantId: 'tenant', workspaceId: 'workspace' },
    principal: f.run.input.principal!,
    transcript: [
      ...sessionContextTranscript([section]),
      { role: 'user' as const, content: 'Read the exact current contents before editing' }
    ],
    historicalEvidence: [evidence],
    tools: [{ id: 'session.evidence.read', inputSchema: { type: 'object' } }]
  };
  return { ...f, trace, evidence, request, result };
}

describe.each(['office-history-v3', 'office-combined-v2'] as const)(
  '%s inspection history',
  (strategy) => {
    it.each([false, true])(
      'retains query and partial-read coverage, supports exact readback and revocation (native=%s)',
      async (native) => {
        const f = await fixture(native);
        const service = new AgentContextService(
          new Context(),
          agentContextConfigSchema.parse({ strategy })
        );
        const runs = { getRun: async () => f.run };
        service.addStrategy(
          strategy === 'office-history-v3'
            ? officeHistoryInspectionStrategy(runs, f.reader)
            : officeCombinedStrategy(runs, f.reader, { authorize: async () => {} }, strategy)
        );
        try {
          const before = structuredClone(f.request);
          const assembled = await service.assemble(f.request);
          expect(f.request).toEqual(before);
          expect(assembled.compactedEntryCount).toBe(1);
          expect(assembled.transcript[0]).toEqual(before.transcript[0]);
          expect(assembled.transcript[2]).toEqual(before.transcript[2]);
          const view = JSON.parse(assembled.transcript[1]!.content);
          const result = native ? view.result.value : view.result;
          expect(result).toMatchObject({
            documentId: 'document',
            version: 2,
            digest: 'a'.repeat(64),
            metadata: {
              partial: true,
              startCharacter: 20,
              nextCharacter: 500,
              matchesTruncated: true,
              warning: 'preserve'
            },
            next: f.result.next
          });
          expect(result.metadata).not.toHaveProperty('text');
          if (native) expect(view.result.diagnostics).toEqual({ warning: 'outer' });
          expect(view.historicalEvidence.omitted).toEqual([
            {
              path: `result.${native ? 'value.' : ''}metadata.text`,
              jsonDigest: historyContentDigest(JSON.stringify(f.result.metadata.text))
            }
          ]);
          const read = view.historicalEvidence.read;
          expect((await f.reader.read(f.run, read.reference, read.digest)).content).toBe(
            f.evidence.content
          );
          const pack = createContextPackManifest(
            { transcript: assembled.transcript, tools: f.request.tools },
            {
              strategyVersion: assembled.strategyVersion,
              historyAdoption: assembled.historyAdoption!
            }
          );
          expect(() =>
            assertContextPackInput(
              { transcript: assembled.transcript, tools: f.request.tools },
              pack
            )
          ).not.toThrow();
          const changed = structuredClone(assembled.transcript);
          changed[1]!.content += 'tampered';
          expect(() =>
            assertContextPackInput({ transcript: changed, tools: f.request.tools }, pack)
          ).toThrow();
          await service.validateHistory(f.request, assembled.historyAdoption!);
          f.authorizeSource.mockResolvedValue(false);
          await expect(
            service.validateHistory(f.request, assembled.historyAdoption!)
          ).rejects.toThrow('source_denied');
          await expect(f.reader.read(f.run, read.reference, read.digest)).rejects.toThrow(
            'source_denied'
          );
        } finally {
          service.release();
        }
      }
    );
  }
);

it.each([false, true])(
  'retains PPTX slide identities, unknown fields and explicit payload hashes (native=%s)',
  async (native) => {
    const f = await fixture(native, true);
    const view = JSON.parse(officeHistoryInspectionView(f.evidence)!);
    const result = native ? view.result.value : view.result;
    expect(result.metadata.slides).toEqual([
      { slideId: 'slide-1', orderKey: 1, warning: 'preserve' }
    ]);
    expect(result.metadata.unsupportedFeatures).toEqual(['keep']);
    expect(view.historicalEvidence.omitted).toHaveLength(2);
    expect(view.historicalEvidence.omitted[0]).toMatchObject({
      path: `result.${native ? 'value.' : ''}metadata.slides[0].elements`,
      items: 1
    });
    expect(JSON.stringify(view)).not.toContain('exact body');
    expect(f.result.metadata.slides![0]!.elements).toHaveLength(1);
  }
);

it('leaves small, failed, unknown-format, unknown-protocol and invalid-digest receipts intact', async () => {
  const f = await fixture(false, true);
  const body = JSON.parse(f.evidence.content);
  const candidates = [
    { ...body, outcome: 'failed' },
    { ...body, result: { ...body.result, format: 'unknown' } },
    {
      ...body,
      result: { ...body.result, metadata: { ...body.result.metadata, protocolVersion: 'future' } }
    },
    {
      ...body,
      result: {
        ...body.result,
        metadata: { ...body.result.metadata, sourceDigest: 'b'.repeat(64) }
      }
    },
    { ...body, result: { ...body.result, format: 'text', metadata: { text: 'small' } } },
    { ...body, result: { ...body.result, proposalId: 'pending' } }
  ];
  for (const candidate of candidates)
    expect(
      officeHistoryInspectionView({ ...f.evidence, content: JSON.stringify(candidate) })
    ).toBeNull();
});

it('keeps v2 and nonhistorical inspection input unchanged, and rejects receipt drift during adoption', async () => {
  const f = await fixture();
  const runs = { getRun: async () => f.run };
  expect(await officeHistoryFactsStrategy(runs, f.reader).project(f.request)).toEqual([]);
  const strategy = officeHistoryInspectionStrategy(runs, f.reader);
  expect(await strategy.project({ ...f.request, historicalEvidence: [] })).toEqual([]);
  expect(await strategy.project({ ...f.request, tools: [] })).toEqual([]);
  const service = new AgentContextService(
    new Context(),
    agentContextConfigSchema.parse({ strategy: strategy.id })
  );
  service.addStrategy(strategy);
  try {
    const result = await service.assemble(f.request);
    f.getCall.mockResolvedValue({
      ...f.trace,
      result: { ...f.result, metadata: { text: 'changed' } }
    });
    await expect(service.validateHistory(f.request, result.historyAdoption!)).rejects.toThrow(
      'changed_or_unavailable'
    );
  } finally {
    service.release();
  }
});
