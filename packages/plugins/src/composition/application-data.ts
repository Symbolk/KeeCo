import { ApplicationError, type ApplicationComponentDriver } from '@keeco/app-store';
import { appJsonSchemaSchema } from '@keeco/contracts';
import { dataChatCapabilities } from '../builtin/data/chat.js';

export interface DataApplicationService {
  probe(): Promise<{ incarnation: string }>;
}

/** Exposes the original data engine's real schemas through app.yaml. */
export function dataApplicationDriver(options: {
  service(): DataApplicationService | undefined;
  probe(): Promise<void>;
}): ApplicationComponentDriver {
  return {
    async prepare({ component, version, signal }) {
      if (component.driver !== 'host' || component.service !== 'keeco.data')
        throw new ApplicationError('app_forbidden');
      signal.throwIfAborted();
      await options.probe();
      const service = options.service();
      if (!service) throw new ApplicationError('app_unavailable');
      const identity = await service.probe();
      let closed = false;
      const verify = async () => {
        signal.throwIfAborted();
        if (closed || options.service() !== service) throw new ApplicationError('app_unavailable');
        await options.probe();
        if ((await service.probe()).incarnation !== identity.incarnation)
          throw new ApplicationError('app_unavailable');
      };
      await verify();
      return {
        exports: [
          {
            name: 'view',
            kind: 'view',
            title: '数据',
            description: '管理已接入的资料和数据。',
            availability: { state: 'available' }
          },
          ...dataChatCapabilities.map((tool) => {
            const declaration = version.definition.capabilities.find(
              (entry) =>
                entry.kind !== 'discovery' &&
                entry.implementation.component === component.key &&
                entry.implementation.export === tool.id
            );
            return {
              name: tool.id,
              kind: tool.sideEffect === 'none' ? ('resource' as const) : ('action' as const),
              title: declaration && declaration.kind !== 'discovery' ? declaration.title : tool.id,
              description: tool.description ?? tool.id,
              inputSchema: appJsonSchemaSchema.parse(JSON.parse(JSON.stringify(tool.inputSchema))),
              availability: {
                state: 'authorization-required' as const,
                reason: '使用时检查数据及来源资料权限。'
              }
            };
          })
        ],
        verify,
        dispose: async () => {
          closed = true;
        }
      };
    }
  };
}
