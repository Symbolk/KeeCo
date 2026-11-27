import type { Plugin } from '@keeco/cordis';
import { isWorkflowCall } from './workflowCardModel';

/** Workflow capsules in the shared status row above the session composer. */
export function createKleinUIPlugin(): Plugin.Object {
  return {
    name: 'keeco-klein-ui',
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.register(
        { name: 'session.call.status', id: 'keeco.klein.workflow', matches: isWorkflowCall },
        async () => (await import('./WorkflowCallCard')).default
      );
      ctx.slots.register(
        {
          name: 'session.call.status',
          id: 'keeco.klein.draft',
          matches: ({ identity }) => identity === 'klein.draft'
        },
        async () => (await import('./WorkflowCallCard')).WorkflowDraftCard
      );
    }
  };
}
