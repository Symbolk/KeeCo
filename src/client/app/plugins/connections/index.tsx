import type { Plugin } from '@keeco/cordis';
import type { SurfaceProps } from '@keeco/shared/pluginUI';

export function createConnectionsUIPlugin(): Plugin.Object {
  return {
    name: 'keeco-connections-ui',
    inject: ['uiSurfaces'],
    apply(ctx) {
      ctx.uiSurfaces.register(ctx, {
        id: 'connections.required',
        slot: 'session.connection-required',
        pluginKey: 'keeco.connections',
        version: '0.1.0',
        contractVersion: 1,
        load: async () => {
          const { SessionConnectionRequiredCard } =
            await import('@keeco/features/connections/SessionConnectionRequiredCard');
          return ({ connection }: SurfaceProps) =>
            connection ? <SessionConnectionRequiredCard {...connection} /> : null;
        }
      });
    }
  };
}
