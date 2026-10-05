import { describe, expect, it } from 'vitest';
import {
  createMemorySessionCore,
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  type SessionExecutionPort
} from '@keeco/session';

describe('neutral Session preserves admitted plugin authority', () => {
  it('retains each queued binding through service reconstruction and refuses divergent token replay', async () => {
    const core = createMemorySessionCore();
    const store = new InMemorySessionStore(core);
    const admission = new InMemorySessionAdmission(core);
    const delivered: unknown[] = [];
    let preflights = 0;
    const port: SessionExecutionPort = {
      async preflight(input) {
        preflights++;
        return {
          ok: true,
          executionBinding: { plugins: structuredClone(input.plugins), revision: preflights }
        };
      },
      async submitRun(input) {
        delivered.push(input.actor.authorityCeiling);
        return { outcome: 'created', runId: `run-${delivered.length}` };
      },
      async cancelRun() {
        return true;
      }
    };
    const scope = { tenantId: 'tenant', workspaceId: 'workspace' };
    const actor = { type: 'human' as const, id: 'user', authorityCeiling: scope };
    let service = new SessionService({ store, admission, execution: port });
    const draft = () => service.createDraft(scope.tenantId, actor);
    const plugins = [
      { installationId: 'installed-cordis', controlVersion: 2, operations: ['consult'] }
    ];
    const first = await service.submit(scope, actor, {
      submissionToken: (await draft()).submissionToken,
      kind: 'advance',
      text: 'first',
      plugins
    });
    if (!first.ok) throw new Error(first.code);
    const body = {
      submissionToken: (await draft()).submissionToken,
      sessionId: first.sessionId,
      kind: 'queue' as const,
      text: 'second',
      plugins: []
    };
    const second = await service.submit(scope, actor, body);
    expect(second).toMatchObject({ ok: true, disposition: 'queued' });
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({ executionBinding: { plugins, revision: 1 } });
    service = new SessionService({ store, admission, execution: port });
    core.runs.observe('run-1', 'succeeded');
    await service.resumeSession(scope, first.sessionId);
    expect(delivered[1]).toMatchObject({ executionBinding: { plugins: [], revision: 2 } });
    expect(preflights).toBe(2);
    expect(await service.submit(scope, actor, body)).toMatchObject({ ok: true });
    expect(delivered).toHaveLength(2);
    expect(preflights).toBe(2);
    expect(await service.submit(scope, actor, { ...body, plugins })).toMatchObject({
      ok: false,
      code: 'submission_conflict'
    });
  });
});
