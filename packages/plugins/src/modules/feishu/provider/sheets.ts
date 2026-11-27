import { ZodError, z } from 'zod';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  type ConnectorDefinition,
  type ConnectorExec
} from '@keeco/connections';
import { feishuDomainOperations, range, type FeishuDomainTransport } from './domain-protocol.js';
import { feishuDomainTransport } from './domain-readers.js';
import { reference } from './workspace.js';

const spreadsheetReference = z
  .string()
  .min(1)
  .max(4096)
  .describe('飞书电子表格 token 或 /sheets/ 链接');

const rangeDescription =
  '读取范围，工作表部分必须是 sheet_id，例如 74670c!A1:B2；sheet_id 从 list-sheets 获取';

// Same strict shape as the domain reader, so a malformed range fails at input
// validation instead of surfacing as a provider data error after the call.
const rangeInput = z
  .object({
    spreadsheetToken: spreadsheetReference,
    range: range.describe(rangeDescription)
  })
  .strict();

const cellsInput = z
  .object({
    spreadsheetToken: spreadsheetReference,
    range: range.describe(rangeDescription),
    include: z
      .array(z.enum(['values', 'formulas']))
      .optional()
      .describe('要读取的内容，省略时同时读取值和公式')
  })
  .strict();

const listInput = z
  .object({
    spreadsheetToken: spreadsheetReference
  })
  .strict();

const readSheetRange = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-data' && entry.id === 'read-sheet-range'
);
if (!readSheetRange) throw new Error('feishu_sheets_operation_missing');
const readRange = readSheetRange.read;

const part = encodeURIComponent;

async function readCells(
  transport: FeishuDomainTransport,
  spreadsheetToken: string,
  range: string,
  render: 'ToString' | 'Formula'
): Promise<{ range: string; values: unknown[][] }> {
  const data = z
    .object({
      valueRange: z.object({
        range: z.string(),
        values: z.array(z.array(z.json())).optional()
      })
    })
    .parse(
      await transport.json(
        `sheets/v2/spreadsheets/${part(spreadsheetToken)}/values/${part(range)}?valueRenderOption=${render}&dateTimeRenderOption=FormattedString&user_id_type=open_id`
      )
    );
  return { range: data.valueRange.range, values: data.valueRange.values ?? [] };
}

/** Chat-facing spreadsheet reads. The domain reader stays application-only;
 * this connector exposes the same reads through the user OAuth lane. */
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
      },
      {
        id: 'cells-get',
        title: '读取飞书电子表格单元格',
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
        inputSchema: z.toJSONSchema(cellsInput),
        timeoutMs: 60_000
      },
      {
        id: 'list-sheets',
        title: '列出飞书电子表格的子表',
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
        inputSchema: z.toJSONSchema(listInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      if (operation === 'list-sheets') {
        const parsed = listInput.safeParse(input);
        if (!parsed.success)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '请提供有效的飞书电子表格 token 或 /sheets/ 链接。'
          );
        const spreadsheetToken = reference(parsed.data.spreadsheetToken, 'sheets');
        const transport = feishuDomainTransport(exec);
        try {
          const data = z
            .object({
              sheets: z
                .object({
                  sheet_id: z.string(),
                  title: z.string(),
                  index: z.number().int().optional(),
                  row_count: z.number().int().optional(),
                  column_count: z.number().int().optional(),
                  frozen_row_count: z.number().int().optional(),
                  frozen_col_count: z.number().int().optional(),
                  hidden: z.boolean().optional()
                })
                .passthrough()
                .array()
            })
            .parse(
              await transport.json(
                `sheets/v3/spreadsheets/${part(spreadsheetToken)}/sheets/query?user_id_type=open_id`
              )
            );
          return { spreadsheetToken, sheets: data.sheets };
        } catch (error) {
          exec.signal.throwIfAborted();
          if (error instanceof ZodError)
            throw new ConnectorInvokeError(
              'feishu_invalid_input',
              '飞书参数或返回数据格式无效，请确认电子表格 token 或 /sheets/ 链接。'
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

      if (operation === 'cells-get') {
        const parsed = cellsInput.safeParse(input);
        if (!parsed.success)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '请提供有效的飞书电子表格 token 或 /sheets/ 链接，以及读取范围。'
          );
        const spreadsheetToken = reference(parsed.data.spreadsheetToken, 'sheets');
        const include = parsed.data.include ?? ['values', 'formulas'];
        const transport = feishuDomainTransport(exec);
        try {
          const result: Record<string, unknown> = {
            spreadsheetToken,
            range: parsed.data.range
          };
          if (include.includes('values')) {
            const values = await readCells(
              transport,
              spreadsheetToken,
              parsed.data.range,
              'ToString'
            );
            result.range = values.range;
            result.values = values.values;
          }
          if (include.includes('formulas')) {
            const formulas = await readCells(
              transport,
              spreadsheetToken,
              parsed.data.range,
              'Formula'
            );
            result.range = formulas.range;
            result.formulas = formulas.values;
          }
          return result;
        } catch (error) {
          exec.signal.throwIfAborted();
          if (error instanceof ZodError)
            throw new ConnectorInvokeError(
              'feishu_invalid_input',
              '飞书参数或返回数据格式无效，请确认 range 为 sheet_id!A1:B2 格式（sheet_id 从 list-sheets 获取）。'
            );
          if (error instanceof ConnectorInvokeError && error.code === 'feishu_folder_not_found')
            throw new ConnectorInvokeError(
              'feishu_sheet_not_found',
              '飞书工作表或范围不存在，请确认 range 的工作表部分是 sheet_id（从 list-sheets 获取）而不是标题。'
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
        if (error instanceof ZodError)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '飞书参数或返回数据格式无效，请确认 range 为 sheet_id!A1:B2 格式（sheet_id 从 list-sheets 获取）。'
          );
        if (error instanceof ConnectorInvokeError && error.code === 'feishu_folder_not_found')
          throw new ConnectorInvokeError(
            'feishu_sheet_not_found',
            '飞书工作表或范围不存在，请确认 range 的工作表部分是 sheet_id（从 list-sheets 获取）而不是标题。'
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
