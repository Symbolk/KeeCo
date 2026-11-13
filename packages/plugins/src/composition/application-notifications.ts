import { z } from 'zod';
import { appJsonSchemaSchema } from '@keeco/contracts';
import { notificationToolDefinitions } from '../builtin/notifications/tools.js';
import type { NotificationService } from '@keeco/notifications';
import { ApplicationError, type ApplicationComponentDriver } from '@keeco/app-store';

/** Borrows the actual Cordis notification service; disposal releases only this installation. */
export function notificationApplicationDriver(options: {
  service(): NotificationService | undefined;
  probe(): Promise<void>;
}): ApplicationComponentDriver {
  return {
    async prepare({ component, signal }) {
      if (component.driver !== 'host' || component.service !== 'keeco.notifications')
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
        signal.throwIfAborted();
      };
      await verify();
      return {
        exports: [
          {
            name: 'view',
            kind: 'view',
            title: '通知',
            description: '查看通知并管理已读状态。',
            availability: { state: 'available' }
          },
          ...notificationToolDefinitions.map((definition) => ({
            name: definition.id === 'notifications.read' ? 'list' : 'markRead',
            kind: definition.sideEffect === 'none' ? ('resource' as const) : ('action' as const),
            title: definition.title,
            description: definition.description,
            // Zod's compiler result carries a non-enumerable validation adapter.
            // Publish only its JSON schema, not that in-process executable metadata.
            inputSchema: appJsonSchemaSchema.parse(
              JSON.parse(JSON.stringify(z.toJSONSchema(definition.schema, { target: 'draft-7' })))
            ),
            availability: {
              state: 'authorization-required' as const,
              reason: '在会话中使用前需要授权。'
            }
          }))
        ],
        verify,
        dispose: async () => {
          closed = true;
        }
      };
    }
  };
}
