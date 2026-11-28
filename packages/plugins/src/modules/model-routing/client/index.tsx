import type { Plugin } from '@keeco/cordis';
export { modelRoutingManagement, modelRoutingSummary } from '../public.js';
export { useAutomaticModelChoice } from './routingSettings';
export { ModelRoutingDecisionRow } from './ModelRoutingDecisionRow';
export { modelRoutingCatalogDetail } from './catalogDetail';

export function createModelRoutingUIPlugin(): Plugin.Object {
  return {
    name: 'keeco-model-routing-ui',
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.register({ name: 'plugin.settings', key: 'model-routing' }, async () => {
        const { ModelRoutingSettings } = await import('./ModelRoutingSettings');
        return ({ scopeKey }) => <ModelRoutingSettings subjectId={scopeKey} />;
      });
      ctx.slots.register({ name: 'plugin.settings', key: 'model-routing-records' }, async () => {
        const { ModelRoutingRecords } = await import('./ModelRoutingRecords');
        return ({ scopeKey }) => <ModelRoutingRecords subjectId={scopeKey} />;
      });
    }
  };
}
