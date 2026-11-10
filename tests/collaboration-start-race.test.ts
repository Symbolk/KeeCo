import { describe, expect, it, vi } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  passthroughAgentContextComposer
} from '@keeco/agent-runtime';
import {
  CollaborationService,
  InMemoryCollaborationStore
} from './helpers/retired-collaboration/index.js';

function latch() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('concurrent native admission and collaboration recovery', () => {
  it('does not turn a lost planning CAS into a second execution attempt', async () => {
    const scope = { tenantId: 'tenant', workspaceId: 'workspace' };
    const store = new InMemoryCollaborationStore();
    const ledger = new InMemoryRunStore();
    const assembling = latch();
    const allowAssembly = latch();
    const updating = latch();
    const allowUpdate = latch();
    let modelCalls = 0;
    const runs = new AgentRunService({
      store: ledger,
      scope,
      authority: 'test',
      context: {
        async assemble(request) {
          assembling.release();
          await allowAssembly.promise;
          return passthroughAgentContextComposer.assemble(request);
        }
      },
      targets: [
        new LocalTrustedTarget(
          {
            id: 'counting',
            async generate() {
              modelCalls++;
              return { content: 'done', toolCalls: [] };
            }
          },
          []
        )
      ]
    });
    const collaboration = new CollaborationService({ store, runs, runLedger: ledger, scope });
    const space = await collaboration.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'race',
      ownerId: 'owner'
    });
    const submit = collaboration.submitRun({
      collaborationId: space.id,
      requestKey: 'once',
      prompt: 'one task'
    });
    await assembling.promise;
    const outer = (await store.listOuterRuns({ collaborationId: space.id, limit: 10 }))[0]!;
    expect(outer.status).toBe('planning');
    const update = store.updateOuterRun.bind(store);
    vi.spyOn(store, 'updateOuterRun').mockImplementation(async (id, version, patch, now) => {
      if (patch.status === 'planning') {
        updating.release();
        await allowUpdate.promise;
      }
      return update(id, version, patch, now);
    });
    const recovering = collaboration.reconcile(outer.id);
    await updating.promise;
    allowAssembly.release();
    const accepted = await submit;
    expect(accepted.outcome).toBe('created');
    allowUpdate.release();
    await recovering;
    expect(await ledger.listRuns(scope, { limit: 10 })).toHaveLength(1);
    expect((await store.getOuterRun(outer.id))?.attemptCount).toBe(1);
    await runs.dispatchAll();
    expect(modelCalls).toBe(1);
  });
});
