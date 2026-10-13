import type { ModelOutputPublication } from '@keeco/agent-runtime';
import type { CollaborationStore } from './store.js';

/**
 * Writes model text onto the collaboration event log as `output.delta`.
 * The native ledger stays the authority for the finished answer; these events
 * are the live projection the runtime channel already forwards.
 */
export function createCollaborationOutputPublisher(
  store: CollaborationStore
): (publication: ModelOutputPublication) => Promise<void> {
  const indexes = new Map<string, number>();
  const tails = new Map<string, Promise<void>>();
  const publish = async (publication: ModelOutputPublication): Promise<void> => {
    if (!publication.text) return;
    const outer = await store.getOuterRun(publication.contextId);
    if (!outer) return;
    const key = `${outer.id}\0${publication.stepId}\0${publication.channel}`;
    const previous = tails.get(key) ?? Promise.resolve();
    const job = previous
      .catch(() => undefined)
      .then(async () => {
        let next = indexes.get(key);
        if (next === undefined)
          next =
            (await maxDeltaIndex(
              store,
              outer.collaborationId,
              outer.id,
              publication.stepId,
              publication.channel
            )) + 1;
        indexes.set(key, next + 1);
        await store.appendEvents(
          outer.collaborationId,
          [
            {
              type: 'output.delta',
              payload: {
                runId: outer.id,
                stepId: publication.stepId,
                index: next,
                turn: publication.turn,
                channel: publication.channel,
                delta: publication.text
              }
            }
          ],
          new Date()
        );
      });
    tails.set(
      key,
      job.then(
        () => undefined,
        () => undefined
      )
    );
    await job;
  };
  return publish;
}

async function maxDeltaIndex(
  store: CollaborationStore,
  collaborationId: string,
  runId: string,
  stepId: string,
  channel: ModelOutputPublication['channel']
): Promise<number> {
  let after = 0;
  let max = 0;
  for (;;) {
    const page = await store.listEvents(collaborationId, after, 200);
    for (const event of page.events) {
      if (event.type !== 'output.delta' || event.payload['runId'] !== runId) continue;
      if (event.payload['stepId'] !== stepId || event.payload['channel'] !== channel) continue;
      const index = event.payload['index'];
      if (typeof index === 'number' && Number.isSafeInteger(index) && index > max) max = index;
    }
    if (page.events.length < 200) return max;
    after = page.cursor;
  }
}
