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

const whiteboardId = z.string().min(1).max(4096).describe('飞书画板 token 或 /board/ 链接');
const whiteboardInput = z.object({ whiteboardId }).strict();

const readNodesOperation = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-whiteboards' && entry.id === 'read-nodes'
);
if (!readNodesOperation) throw new Error('feishu_whiteboard_operation_missing');
const readNodes = readNodesOperation.read;

const part = encodeURIComponent;

function extractSyntax(nodes: unknown): { code: string; syntaxType: 'plantuml' | 'mermaid' }[] {
  const parsed = z.array(z.record(z.string(), z.json())).parse(nodes);
  const blocks: { code: string; syntaxType: 'plantuml' | 'mermaid' }[] = [];
  for (const node of parsed) {
    const syntax = node['syntax'];
    if (!syntax || typeof syntax !== 'object' || Array.isArray(syntax)) continue;
    const record = syntax as Record<string, unknown>;
    const code = typeof record['code'] === 'string' ? record['code'] : '';
    const type = Number(record['syntax_type']);
    if (code && type === 1) blocks.push({ code, syntaxType: 'plantuml' });
    else if (code && type === 2) blocks.push({ code, syntaxType: 'mermaid' });
  }
  return blocks;
}

/** Chat-facing whiteboard reads. The domain reader stays application-only;
 * this connector exposes nodes and diagram source through the user OAuth lane. */
export function createFeishuWhiteboardConnector(): ConnectorDefinition {
  const scopes: string[][] = [['board:whiteboard:node:read']];
  return {
    id: 'feishu-whiteboard',
    provider: 'feishu',
    version: '1.0.0',
    operations: [
      {
        id: 'read-nodes',
        title: '读取飞书画板节点',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: scopes,
        resourceType: 'feishu.whiteboard',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(whiteboardInput),
        timeoutMs: 60_000
      },
      {
        id: 'export-source',
        title: '提取飞书画板图表源码',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: scopes,
        resourceType: 'feishu.whiteboard',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(whiteboardInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      const parsed = whiteboardInput.safeParse(input);
      if (!parsed.success)
        throw new ConnectorInvokeError(
          'feishu_invalid_input',
          '请提供有效的飞书画板 token 或 /board/ 链接。'
        );
      const id = reference(parsed.data.whiteboardId, 'whiteboard');
      try {
        if (operation === 'read-nodes')
          return await readNodes({ whiteboardId: id }, feishuDomainTransport(exec));

        if (operation === 'export-source') {
          const { nodes } = z
            .object({ nodes: z.array(z.unknown()) })
            .parse(
              await feishuDomainTransport(exec).json(
                `board/v1/whiteboards/${part(id)}/nodes?user_id_type=open_id`
              )
            );
          const blocks = extractSyntax(nodes);
          if (blocks.length === 1) return { whiteboardId: id, ...blocks[0], reason: null };
          return {
            whiteboardId: id,
            code: null,
            syntaxType: null,
            reason: blocks.length === 0 ? 'none' : 'multiple'
          };
        }

        throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
      } catch (error) {
        exec.signal.throwIfAborted();
        if (error instanceof ZodError)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '飞书画板参数或返回数据格式无效，请确认画板链接后重试。'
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
