import {
  StreamableHTTPClientTransport,
  isInitializeRequest,
  isJSONRPCRequest
} from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

/** Bridge an already-authorized local endpoint without interpreting its tools or credentials. */
export async function startMcpStdioBridge(options: {
  endpoint: URL;
  requestInit: RequestInit;
  fetch: typeof globalThis.fetch;
}): Promise<void> {
  const local = new StdioServerTransport();
  const remote = new StreamableHTTPClientTransport(options.endpoint, {
    requestInit: options.requestInit,
    fetch: options.fetch
  });
  let initializeId: string | number | undefined;
  remote.onmessage = (message) => {
    if (
      'result' in message &&
      message.id === initializeId &&
      typeof message.result.protocolVersion === 'string'
    )
      remote.setProtocolVersion(message.result.protocolVersion);
    void local.send(message);
  };
  local.onmessage = (message) => {
    if (isJSONRPCRequest(message) && isInitializeRequest(message)) initializeId = message.id;
    void remote.send(message).catch(() => {
      if (isJSONRPCRequest(message))
        void local.send({
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: -32603,
            message:
              'KeeCo MCP request failed. Check that KeeCo is running and the grant is active.'
          }
        });
    });
  };
  local.onclose = () => {
    void remote.close();
  };
  try {
    await remote.start();
    await local.start();
  } catch (error) {
    await Promise.allSettled([local.close(), remote.close()]);
    throw error;
  }
}
