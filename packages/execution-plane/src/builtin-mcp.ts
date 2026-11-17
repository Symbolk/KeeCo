import { localizedAssetField } from '@keeco/contracts';

import { McpServer, InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import type { BuiltinToolContribution } from '@keeco/plugins/builtin';

export type BuiltinToolDispatch = (
  name: string,
  arguments_: Record<string, unknown>,
  signal: AbortSignal
) => Promise<Record<string, unknown>>;

/** A host-bound connection. There is deliberately no model-supplied actor,
 * run ID, confirmation flag, or direct domain-service execution entry. */
export function createBuiltinMcpServer(
  definitions: readonly BuiltinToolContribution[],
  dispatch: BuiltinToolDispatch
): McpServer {
  const service = definitions[0]?.mcpServer;
  const server = new McpServer(
    service && definitions.every((tool) => tool.mcpServer?.key === service.key)
      ? { name: service.key, title: service.name, version: service.version }
      : { name: 'keeco-system', version: '1.0.0' }
  );
  for (const tool of definitions)
    server.registerTool(
      tool.id,
      {
        title: tool.display
          ? `${localizedAssetField(tool.display, 'provider')} · ${localizedAssetField(tool.display, 'operation')}`
          : tool.id,
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { readOnlyHint: (tool.sideEffect ?? 'none') === 'none' }
      },
      async (args, context) => {
        const result = await dispatch(tool.id, args, context.mcpReq.signal);
        return {
          structuredContent: result,
          content: [{ type: 'text' as const, text: JSON.stringify(result) }]
        };
      }
    );
  return server;
}

/** Same-process MCP uses the standard protocol over linked transports. This
 * adapter runs ONLY after the owner has resolved the sealed run and approval.
 * Each connection is bound to one dispatch, so concurrent users cannot exchange
 * principals through mutable shared connection context. */
export async function callBuiltinMcp(
  tool: BuiltinToolContribution,
  args: Record<string, unknown>,
  dispatch: BuiltinToolDispatch,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  signal?.throwIfAborted();
  let failure: unknown;
  let active: Promise<Record<string, unknown>> | undefined;
  const server = createBuiltinMcpServer([tool], async (name, input, cancellation) => {
    try {
      active = dispatch(
        name,
        input,
        signal ? AbortSignal.any([signal, cancellation]) : cancellation
      );
      return await active;
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  const client = new Client({ name: 'keeco-trusted-runtime', version: '1.0.0' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(remote);
    await client.connect(local);
    const result = await client.callTool(
      { name: tool.id, arguments: args },
      {
        ...(signal ? { signal } : {}),
        timeout: tool.executionTimeoutMs ?? 90_000
      }
    );
    if (result.isError) throw failure ?? new Error('builtin_mcp_call_failed');
    if (!result.structuredContent) throw new Error('builtin_mcp_result_missing');
    return result.structuredContent as Record<string, unknown>;
  } finally {
    await active?.catch(() => undefined);
    await Promise.allSettled([client.close(), server.close()]);
  }
}
