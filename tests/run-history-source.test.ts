import { describe, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { AgentContextService, agentContextConfigSchema } from '@keeco/agent-context';
import {
  InMemoryRunStore,
  runHistorySource,
  sessionContextTranscript,
  type RunHistorySource
} from '@keeco/agent-runtime';
import { officeHistoryFactsStrategy } from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';

describe('independent Run history source', () => {
  it('retains the complete sealed snapshot but excludes execution data and does not expose mutable store references', async () => {
    const f = await evidenceFixture(),
      store = new InMemoryRunStore();
    await store.submitRun({
      runId: f.run.id,
      taskId: 'task',
      authority: 'test',
      idempotencyKey: 'key',
      idempotencyDigest: 'digest',
      tenantId: f.run.tenantId,
      workspaceId: f.run.workspaceId,
      prompt: 'UNRELATED_EXECUTION_DATA'.repeat(10000),
      tools: [],
      budget: { maxCalls: null, maxAttemptsPerCall: null, runDeadlineMs: null },
      binding: f.run.binding,
      principal: f.run.input.principal!,
      history: null,
      sessionContext: f.run.input.sessionContext!,
      now: new Date(0)
    });
    const full = (await store.getRun(f.run.id))!,
      source = (await store.getHistorySource(f.run.id))!;
    expect(source).toEqual(runHistorySource(full));
    expect(source.input.sessionContext).toEqual(f.run.input.sessionContext);
    expect(JSON.stringify(source)).not.toContain('UNRELATED_EXECUTION_DATA');
    expect(source).not.toHaveProperty('driverState');
    source.input.sessionContext!.sections[0]!.text = 'changed';
    expect((await store.getHistorySource(f.run.id))!.input.sessionContext).toEqual(
      f.run.input.sessionContext
    );
    expect(await store.getHistorySource('missing')).toBeNull();
  });

  it('uses fresh minimal sources for projection and validation, preserving full-port compatibility', async () => {
    const f = await evidenceFixture();
    const request = {
      runId: f.run.id,
      iteration: 1,
      scope: { tenantId: f.run.tenantId, workspaceId: f.run.workspaceId },
      principal: f.run.input.principal!,
      sessionId: 'session',
      transcript: sessionContextTranscript([f.section]),
      historicalEvidence: [f.evidence],
      tools: [
        {
          id: 'session.evidence.read',
          inputSchema: { type: 'object', properties: { part: { enum: ['receipt', 'arguments'] } } }
        }
      ]
    };
    const getRun = vi.fn(async () => f.run),
      getHistorySource = vi.fn(async (): Promise<RunHistorySource | null> =>
        runHistorySource(f.run)
      );
    const composer = new AgentContextService(
      new Context(),
      agentContextConfigSchema.parse({ strategy: 'office-history-v2' })
    );
    composer.addStrategy(officeHistoryFactsStrategy({ getRun, getHistorySource }, f.reader));
    const projected = await composer.projectHistory(request);
    expect(projected.historyAdoption).toBeDefined();
    expect(getHistorySource).toHaveBeenCalled();
    expect(getRun).not.toHaveBeenCalled();
    const fallback = new AgentContextService(
      new Context(),
      agentContextConfigSchema.parse({ strategy: 'office-history-v2' })
    );
    fallback.addStrategy(officeHistoryFactsStrategy({ getRun }, f.reader));
    expect((await fallback.projectHistory(request)).transcript).toEqual(projected.transcript);
    getRun.mockClear();
    getHistorySource.mockResolvedValueOnce(null);
    await expect(composer.validateHistory(request, projected.historyAdoption!)).rejects.toThrow(
      'context_mismatch'
    );
    getHistorySource.mockResolvedValueOnce({ ...runHistorySource(f.run), id: 'wrong' });
    await expect(composer.validateHistory(request, projected.historyAdoption!)).rejects.toThrow(
      'context_mismatch'
    );
    getHistorySource.mockRejectedValueOnce(new Error('source unavailable'));
    await expect(composer.validateHistory(request, projected.historyAdoption!)).rejects.toThrow(
      'source unavailable'
    );
    expect(getRun).not.toHaveBeenCalled();
    // The digest string stays unchanged: the source body must still be reread and verified.
    f.run.input.sessionContext!.sections[0]!.text = JSON.stringify({
      traceReference: f.evidence.reference,
      trace: { ...f.trace, result: { different: true } }
    });
    await expect(composer.validateHistory(request, projected.historyAdoption!)).rejects.toThrow(
      'not_in_snapshot'
    );
  });
});
