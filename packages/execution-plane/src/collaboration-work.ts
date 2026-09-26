import { Service, type Context, type Plugin } from 'cordis';
import { CollaborationWorkService, type CollaborationWorkStore } from '@keeco/collaboration';

declare module 'cordis' {
  interface Context {
    collaborationWork: CollaborationWorkHost;
  }
}
export class CollaborationWorkHost extends Service {
  readonly work: CollaborationWorkService;
  constructor(ctx: Context, store: CollaborationWorkStore) {
    super(ctx, 'collaborationWork');
    this.work = new CollaborationWorkService(store);
  }
}
export function createCollaborationWorkPlugin(store: CollaborationWorkStore): Plugin.Object {
  return {
    name: 'keeco-collaboration-work',
    apply(ctx) {
      const host = new CollaborationWorkHost(ctx, store);
      ctx.effect(() => () => host.work.close(), 'collaboration-work');
    }
  };
}
