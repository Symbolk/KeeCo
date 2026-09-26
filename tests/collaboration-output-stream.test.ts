import { describe, expect, it } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities,
  type ModelClient
} from '@keeco/agent-runtime';
import {
  CollaborationContextService,
  CollaborationService,
  InMemoryCollaborationStore,
  createCollaborationOutputPublisher
} from '@keeco/collaboration';
import { projectedLegacyRunOutputDeltas } from '../apps/api/src/collaboration-ws.js';

const scope = { tenantId: 'tenant-stream', workspaceId: 'ws-stream' };

describe('collaboration model output stream', () => {
  it('publishes model text as output.delta before the run settles', async () => {
    const store = new InMemoryCollaborationStore();
    const ledger = new InMemoryRunStore();
    const context = new CollaborationContextService(store, { allowTrustedLocal: true });
    const pieces = ['你好', '，', '世界'];
    const model: ModelClient = {
      id: 'stream-test',
      async generate(request) {
        expect(request.stream).toBe(true);
        request.onDelta?.({ toolCall: { index: 0, arguments: '{"ignored":true}' } });
        request.onDelta?.({ reasoning: '先核对' });
        for (const piece of pieces) request.onDelta?.({ text: piece });
        return { content: pieces.join(''), reasoning: '先核对', toolCalls: [] };
      }
    };
    const runs = new AgentRunService({
      store: ledger,
      targets: [new LocalTrustedTarget(model, builtinTestCapabilities())],
      authority: 'stream-test',
      scope,
      workerId: 'stream-worker',
      contextReader: context,
      onModelDelta: createCollaborationOutputPublisher(store)
    });
    const collab = new CollaborationService({
      store,
      runs,
      runLedger: ledger,
      scope,
      context
    });
    const collaboration = await collab.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'stream',
      ownerId: 'user-1'
    });
    const submitted = await collab.submitRun({
      collaborationId: collaboration.id,
      requestKey: 'stream-1',
      prompt: '打个招呼'
    });
    if (submitted.outcome !== 'created')
      throw new Error(`run was not created: ${submitted.outcome}`);
    const head = (await store.listEvents(collaboration.id, 0, 1)).head;
    const live: string[] = [];
    store.subscribeEvents(collaboration.id, head, (events) => {
      for (const event of events) {
        if (event.type === 'output.delta') live.push(String(event.payload['delta']));
      }
    });

    await runs.dispatchAll();

    const page = await store.listEvents(collaboration.id, head, 20);
    const deltas = page.events.filter((event) => event.type === 'output.delta');
    expect(deltas.map((event) => [event.payload['channel'], event.payload['delta']])).toEqual([
      ['reasoning', '先核对'],
      ['answer', '你好，世界']
    ]);
    expect(live.join('')).toBe('先核对你好，世界');
    expect(deltas.map((event) => event.payload['index'])).toEqual([1, 1]);
    expect(deltas[0]?.payload).toMatchObject({
      runId: submitted.run.id,
      channel: 'reasoning',
      turn: 1
    });
    expect(typeof deltas[0]?.payload['stepId']).toBe('string');
    const recovered = await projectedLegacyRunOutputDeltas(collab, collaboration.id, [
      submitted.run.id
    ]);
    expect(recovered.get(submitted.run.id)?.get(String(deltas[0]?.payload['stepId']))).toEqual([
      expect.objectContaining({ kind: 'reasoning', text: '先核对' }),
      expect.objectContaining({ kind: 'answer', text: '你好，世界' })
    ]);

    const settled = await collab.reconcile(submitted.run.id);
    expect(settled?.status).toBe('succeeded');
  });
});
