import { z } from 'zod';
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

const rangeInput = z
  .object({
    spreadsheetToken: z.string().min(1).max(4096).describe('飞书电子表格 token 或 /sheets/ 链接'),
    range: z.string().min(1).max(100).describe('读取范围，例如 Sheet1!A1:B2')
  })
  .strict();

const readSheetRange = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-data' && entry.id === 'read-sheet-range'
);
if (!readSheetRange) throw new Error('feishu_sheets_operation_missing');
const readRange = readSheetRange.read;

/** Chat-facing spreadsheet range reading. The domain reader stays
 * application-only; this connector exposes the same read through the user
 * OAuth lane. */
export function createFeishuSheetsConnector(): ConnectorDefinition {
  return {
    id: 'feishu-sheets',
    provider: 'feishu',
    version: '1.0.0',
    operations: [
      {
        id: 'read-sheet-range',
        title: '读取飞书电子表格范围',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: [
          ['sheets:spreadsheet:readonly'],
          ['sheets:spreadsheet'],
          ['drive:drive:readonly'],
          ['drive:drive']
        ],
        resourceType: 'feishu.spreadsheet',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(rangeInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      if (operation !== 'read-sheet-range')
        throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
      const parsed = rangeInput.safeParse(input);
      if (!parsed.success)
        throw new ConnectorInvokeError(
          'feishu_invalid_input',
          '请提供有效的飞书电子表格 token 或 /sheets/ 链接，以及读取范围。'
        );
      const spreadsheetToken = reference(parsed.data.spreadsheetToken, 'sheets');
      try {
        return await readRange(
          { spreadsheetToken, range: parsed.data.range },
          feishuDomainTransport(exec)
        );
      } catch (error) {
        exec.signal.throwIfAborted();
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
