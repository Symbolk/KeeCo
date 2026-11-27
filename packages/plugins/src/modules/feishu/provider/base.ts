import { ZodError, z } from 'zod';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  type ConnectorDefinition,
  type ConnectorExec
} from '@keeco/connections';
import { feishuDomainOperations, token, type FeishuDomainTransport } from './domain-protocol.js';
import { feishuDomainTransport } from './domain-readers.js';
import { reference } from './workspace.js';

const appToken = z.string().min(1).max(4096).describe('飞书多维表格 app_token 或 /base/ 链接');
// Same strict shape as the domain reader (token.max(50)), so a malformed ID
// fails at input validation instead of surfacing as a provider data error.
const tableId = token.max(50).describe('数据表 ID，从 table-list 获取');

const recordsInput = z.object({ appToken, tableId }).strict();
const tablesInput = z.object({ appToken }).strict();
const fieldsInput = z.object({ appToken, tableId }).strict();

const readBaseRecords = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-data' && entry.id === 'read-base-records'
);
if (!readBaseRecords) throw new Error('feishu_base_operation_missing');
const readRecords = readBaseRecords.read;

const table = z
  .object({
    table_id: z.string(),
    name: z.string(),
    revision: z.number().int().optional()
  })
  .passthrough();

const field = z
  .object({
    field_id: z.string(),
    field_name: z.string(),
    type: z.number().int().optional(),
    ui_type: z.string().optional(),
    is_primary: z.boolean().optional(),
    description: z.string().optional()
  })
  .passthrough();

const part = encodeURIComponent;

async function listAll<T>(
  transport: FeishuDomainTransport,
  path: string,
  item: z.ZodType<T>
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const data = z
      .object({
        items: z.array(item).optional(),
        has_more: z.boolean().optional(),
        page_token: z.string().optional()
      })
      .parse(
        await transport.json(
          `${path}?page_size=100&user_id_type=open_id${cursor ? `&page_token=${part(cursor)}` : ''}`
        )
      );
    items.push(...(data.items ?? []));
    cursor = data.has_more ? data.page_token : undefined;
    if (!cursor) break;
  }
  return items;
}

/** Chat-facing Base reads. The domain reader stays application-only; this
 * connector exposes records, tables and fields through the user OAuth lane. */
export function createFeishuBaseConnector(): ConnectorDefinition {
  const scopes: Record<'records' | 'tables' | 'fields', string[][]> = {
    records: [['base:record:read'], ['base:record:retrieve']],
    tables: [['base:table:read']],
    fields: [['base:field:read']]
  };
  return {
    id: 'feishu-base',
    provider: 'feishu',
    version: '1.0.0',
    operations: [
      {
        id: 'read-base-records',
        title: '读取飞书多维表格记录',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: scopes.records,
        resourceType: 'feishu.base-table',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(recordsInput),
        timeoutMs: 60_000
      },
      {
        id: 'table-list',
        title: '列出飞书多维表格的数据表',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: scopes.tables,
        resourceType: 'feishu.base-table',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(tablesInput),
        timeoutMs: 60_000
      },
      {
        id: 'field-list',
        title: '列出飞书多维表格的字段',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: scopes.fields,
        resourceType: 'feishu.base-table',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(fieldsInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      const transport = feishuDomainTransport(exec);
      try {
        if (operation === 'table-list') {
          const parsed = tablesInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError(
              'feishu_invalid_input',
              '请提供有效的飞书多维表格 app_token 或 /base/ 链接。'
            );
          const token = reference(parsed.data.appToken, 'base');
          return {
            appToken: token,
            tables: await listAll(transport, `bitable/v1/apps/${part(token)}/tables`, table)
          };
        }
        if (operation === 'field-list') {
          const parsed = fieldsInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError(
              'feishu_invalid_input',
              '请提供有效的飞书多维表格 app_token 和数据表 ID。'
            );
          const token = reference(parsed.data.appToken, 'base');
          return {
            appToken: token,
            tableId: parsed.data.tableId,
            fields: await listAll(
              transport,
              `bitable/v1/apps/${part(token)}/tables/${part(parsed.data.tableId)}/fields`,
              field
            )
          };
        }
        if (operation !== 'read-base-records')
          throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
        const parsed = recordsInput.safeParse(input);
        if (!parsed.success)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '请提供有效的飞书多维表格 app_token 和数据表 ID。'
          );
        return await readRecords(
          {
            appToken: reference(parsed.data.appToken, 'base'),
            tableId: parsed.data.tableId
          },
          transport
        );
      } catch (error) {
        exec.signal.throwIfAborted();
        if (error instanceof ZodError)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '飞书参数或返回数据格式无效，请确认数据表 ID 来自 table-list 的返回。'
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
