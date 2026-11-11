import type { Plugin } from '@keeco/cordis';
import type { SurfaceProps } from '@keeco/shared/pluginUI/index';
export function createModelRoutingUIPlugin(): Plugin.Object {
  return {
    name: 'keeco-model-routing-ui',
    inject: ['uiSurfaces'],
    apply(ctx) {
      ctx.uiSurfaces.register(ctx, {
        id: 'model-routing.settings',
        slot: 'settings.task-defaults',
        pluginKey: 'keeco.model-routing',
        version: '0.1.0',
        contractVersion: 1,
        load: async () => {
          const { ModelRoutingSettings } = await import('./ModelRoutingSettings');
          return ({ settings }: SurfaceProps) => (
            <ModelRoutingSettings subjectId={settings?.subjectId} models={settings?.models ?? []} />
          );
        }
      });
    }
  };
}
