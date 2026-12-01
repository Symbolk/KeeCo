import { ZodError, z } from 'zod';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  type ConnectorDefinition,
  type ConnectorExec
} from '@keeco/connections';
import { feishuDomainOperations } from './domain-protocol.js';
import { feishuDomainTransport } from './domain-readers.js';
import { reference } from './workspace.js';

const folderInput = z
  .object({
    folderToken: z
      .string()
      .max(4096)
      .optional()
      .describe('云盘文件夹 token 或 /drive/folder/ 链接；省略时列出根目录')
  })
  .strict();

// Feishu's root folder has no token; `0` and `root` are the aliases users and
// models reach for, and an omitted value means the same thing.
const rootFolderTokens = new Set(['', '0', 'root']);

const listFiles = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-files' && entry.id === 'list-files'
);
if (!listFiles) throw new Error('feishu_drive_operation_missing');
const readListFiles = listFiles.read;

/** Chat-facing Drive browsing. The domain reader stays application-only; this
 * connector exposes the same read through the user OAuth lane. */
export function createFeishuDriveConnector(): ConnectorDefinition {
  return {
    id: 'feishu-drive',
    provider: 'feishu',
    version: '1.0.0',
    operations: [
      {
        id: 'list-files',
        title: '读取飞书文件夹',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: [
          ['space:document:retrieve'],
          ['drive:drive:readonly'],
          ['drive:drive']
        ],
        resourceType: 'feishu.folder',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(folderInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      if (operation !== 'list-files')
        throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
      const parsed = folderInput.safeParse(input);
      if (!parsed.success)
        throw new ConnectorInvokeError(
          'feishu_invalid_input',
          '请提供有效的飞书文件夹 token 或 /drive/folder/ 链接。'
        );
      const requested = parsed.data.folderToken?.trim();
      const folderToken =
        !requested || rootFolderTokens.has(requested.toLowerCase())
          ? undefined
          : reference(requested, 'drive/folder');
      try {
        return await readListFiles({ folderToken }, feishuDomainTransport(exec));
      } catch (error) {
        exec.signal.throwIfAborted();
        if (error instanceof ZodError)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '飞书参数或返回数据格式无效，请确认文件夹 token 或 /drive/folder/ 链接。'
          );
        if (
          error instanceof ConnectionInvokeError ||
          error instanceof EgressError ||
          error instanceof ConnectorInvokeError
        )
          throw error;
        throw new ConnectorInvokeError(
          'feishu_response_invalid',
          '飞书返回的数据不完整或格式无效，请稍后重试。'
        );
      }
    }
  };
}
