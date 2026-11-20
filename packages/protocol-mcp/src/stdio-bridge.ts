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
  signal?: AbortSignal;
}): Promise<void> {
  const local = new StdioServerTransport();
  const remote = new StreamableHTTPClientTransport(options.endpoint, {
    requestInit: options.requestInit,
    fetch: options.fetch
  });
  let initializeId: string | number | undefined;
  let closed = false;
  const closeBoth = () => {
    if (closed) return;
    closed = true;
    void Promise.allSettled([local.close(), remote.close()]);
  };
  remote.onmessage = (message) => {
    if (
      'result' in message &&
      message.id === initializeId &&
      typeof message.result.protocolVersion === 'string'
    )
      remote.setProtocolVersion(message.result.protocolVersion);
    void local.send(message).catch(closeBoth);
  };
  local.onmessage = (message) => {
    if (isJSONRPCRequest(message) && isInitializeRequest(message)) initializeId = message.id;
    void remote.send(message).catch(() => {
      if (isJSONRPCRequest(message))
        void local
          .send({
            jsonrpc: '2.0',
            id: message.id,
            error: {
              code: -32603,
              message:
                'KeeCo MCP request failed. Check that KeeCo is running and the grant is active.'
            }
          })
          .catch(() => {});
    });
  };
  // A remote SSE/HTTP failure or a local stdio disconnect must close both sides,
  // otherwise the desktop client is left with a half-open stdio connection. The
  // `closed` guard stops the two onclose handlers from recursing into each other.
  remote.onclose = closeBoth;
  remote.onerror = closeBoth;
  local.onclose = closeBoth;
  if (options.signal) {
    if (options.signal.aborted) {
      closeBoth();
      return;
    }
    options.signal.addEventListener('abort', closeBoth, { once: true });
  }
  try {
    await remote.start();
    await local.start();
  } catch (error) {
    closeBoth();
    if (options.signal?.aborted) return;
    throw error;
  }
}
