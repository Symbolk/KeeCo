import { z } from 'zod';
import { appJsonSchemaSchema } from '@keeco/contracts';
import { officeToolDefinitions } from '../builtin/office/tools.js';
import type { OfficeHost } from '../builtin/office/plugin.js';
import { ApplicationError, type ApplicationComponentDriver } from '@keeco/app-store';

/** The same Office host, schemas and resource owners as the document workspace. */
export function documentApplicationDriver(options: {
  service(): OfficeHost | undefined;
  probe(): Promise<void>;
  mobile: boolean;
}): ApplicationComponentDriver {
  return {
    async prepare({ component, version, signal }) {
      if (component.driver !== 'host' || component.service !== 'keeco.documents')
        throw new ApplicationError('app_forbidden');
      signal.throwIfAborted();
      await options.probe();
      const service = options.service();
      if (!service) throw new ApplicationError('app_unavailable');
      const identity = service.probe();
      let closed = false;
      const verify = async () => {
        signal.throwIfAborted();
        if (closed || options.service() !== service) throw new ApplicationError('app_unavailable');
        await options.probe();
        if (service.probe().incarnation !== identity.incarnation)
          throw new ApplicationError('app_unavailable');
      };
      await verify();
      return {
        exports: [
          {
            name: 'view',
            kind: 'view',
            title: '文档',
            description: '浏览、编辑和导出个人文档。',
            availability: { state: 'available' }
          },
          ...officeToolDefinitions(service).map((tool) => {
            const declaration = version.definition.capabilities.find(
              (entry) =>
                entry.kind !== 'discovery' &&
                entry.implementation.component === component.key &&
                entry.implementation.export === tool.operation
            );
            const readable = tool.sideEffect === 'none';
            const unavailable =
              options.mobile &&
              !readable &&
              !['open', 'export', 'setdefaults'].includes(tool.operation);
            return {
              name: tool.operation,
              kind: readable ? ('resource' as const) : ('action' as const),
              title:
                declaration && declaration.kind !== 'discovery'
                  ? declaration.title
                  : tool.operation,
              description: tool.description,
              inputSchema: appJsonSchemaSchema.parse(
                JSON.parse(JSON.stringify(z.toJSONSchema(tool.schema, { target: 'draft-7' })))
              ),
              availability: {
                state: unavailable ? ('unavailable' as const) : ('authorization-required' as const),
                reason: unavailable
                  ? '此设备暂不支持这项文档操作。'
                  : '使用时检查文档及来源文件权限。'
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
