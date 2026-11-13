import { z } from 'zod';
import { appJsonSchemaSchema } from '@keeco/contracts';
import { fileToolDefinitions } from '../builtin/files/tools.js';
import type { PersonalFilesService } from '../builtin/files/service.js';
import { ApplicationError, type ApplicationComponentDriver } from '@keeco/app-store';

/** Borrows the actual Cordis file service; disposal releases only this installation. */
export function fileApplicationDriver(options: {
  service(): PersonalFilesService | undefined;
  probe(): Promise<void>;
  canManage: boolean;
}): ApplicationComponentDriver {
  return {
    async prepare({ component, signal }) {
      if (component.driver !== 'host' || component.service !== 'keeco.files')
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
            title: '文件',
            description: '整理个人文件、导入资料并使用会话附件。',
            availability: { state: 'available' }
          },
          ...['import', 'attachment-read'].map((name) => ({
            name,
            kind: name === 'import' ? ('action' as const) : ('resource' as const),
            title: name === 'import' ? '导入文件' : '读取会话附件',
            description: '通过原有文件入口处理已授权的附件。',
            availability: {
              state: 'authorization-required' as const,
              reason: '使用时检查文件权限。'
            }
          })),
          ...fileToolDefinitions.map((definition) => ({
            name: definition.id === 'files.read' ? 'get' : definition.id.slice(6),
            kind: definition.sideEffect === 'none' ? ('resource' as const) : ('action' as const),
            title: definition.title,
            description: definition.description,
            // Zod's compiler result carries a non-enumerable validation adapter.
            // Publish only its JSON schema, not that in-process executable metadata.
            inputSchema: appJsonSchemaSchema.parse(
              JSON.parse(JSON.stringify(z.toJSONSchema(definition.schema, { target: 'draft-7' })))
            ),
            availability: {
              state:
                definition.id === 'files.manage' && !options.canManage
                  ? ('unavailable' as const)
                  : ('authorization-required' as const),
              reason:
                definition.id === 'files.manage' && !options.canManage
                  ? '此设备仅支持浏览和预览文件。'
                  : '在会话中使用前需要授权。'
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
