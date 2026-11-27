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

const minuteInput = z
  .object({
    minuteToken: z.string().min(1).max(4096).describe('飞书妙记 token 或 /minutes/ 链接')
  })
  .strict();

const readTranscriptOperation = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-meetings' && entry.id === 'read-transcript'
);
if (!readTranscriptOperation) throw new Error('feishu_minutes_operation_missing');
const readTranscript = readTranscriptOperation.read;

/** Chat-facing Minutes transcript reading. The domain reader stays
 * application-only; this connector exposes the same read through the user
 * OAuth lane. */
export function createFeishuMinutesConnector(): ConnectorDefinition {
  return {
    id: 'feishu-minutes',
    provider: 'feishu',
    version: '1.0.0',
    operations: [
      {
        id: 'read-transcript',
        title: '读取飞书妙记转写',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: [['minutes:minutes.transcript:export']],
        resourceType: 'feishu.minute',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(minuteInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      if (operation !== 'read-transcript')
        throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
      const parsed = minuteInput.safeParse(input);
      if (!parsed.success)
        throw new ConnectorInvokeError(
          'feishu_invalid_input',
          '请提供有效的飞书妙记 token 或 /minutes/ 链接。'
        );
      const minuteToken = reference(parsed.data.minuteToken, 'minutes');
      try {
        return await readTranscript({ minuteToken }, feishuDomainTransport(exec));
      } catch (error) {
        exec.signal.throwIfAborted();
        if (error instanceof ZodError)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '请提供有效的飞书妙记 token（24 位）或 /minutes/ 链接。'
          );
        if (error instanceof ConnectorInvokeError && error.code === 'feishu_permission_denied')
          throw new ConnectorInvokeError(
            'feishu_permission_denied',
            '当前账号没有该妙记的访问权限，请确认妙记在同一租户，或先在飞书里把转写共享给应用。'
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
