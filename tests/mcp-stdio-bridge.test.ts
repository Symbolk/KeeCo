import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

  class MockStdioServerTransport {
    static latest: MockStdioServerTransport | null = null;
    onmessage?: (message: Record<string, unknown>) => void;
    onclose?: () => void;
    onerror?: (error: Error) => void;
    readonly start = vi.fn(async () => undefined);
    readonly close = vi.fn(async () => undefined);
    readonly send = vi.fn(async (_message: Record<string, unknown>) => undefined);
    constructor() {
      MockStdioServerTransport.latest = this;
    }
  }

  class MockStreamableHTTPClientTransport {
    static latest: MockStreamableHTTPClientTransport | null = null;
    static failStart = false;
    onmessage?: (message: Record<string, unknown>) => void;
    onclose?: () => void;
    onerror?: (error: Error) => void;
    readonly start = vi.fn(async () => {
      if (MockStreamableHTTPClientTransport.failStart) throw Error('start failed');
    });
    readonly close = vi.fn(async () => undefined);
    readonly send = vi.fn(async (_message: Record<string, unknown>) => undefined);
    readonly setProtocolVersion = vi.fn();
    constructor(_endpoint: URL, _options: unknown) {
      MockStreamableHTTPClientTransport.latest = this;
    }
  }

  return {
    MockStdioServerTransport,
    MockStreamableHTTPClientTransport,
    isInitializeRequest: (message: unknown) => isRecord(message) && message.method === 'initialize',
    isJSONRPCRequest: (message: unknown) =>
      isRecord(message) && 'id' in message && 'method' in message
  };
});

vi.mock('@modelcontextprotocol/server/stdio', () => ({
  StdioServerTransport: mocks.MockStdioServerTransport
}));

vi.mock('@modelcontextprotocol/client', () => ({
  StreamableHTTPClientTransport: mocks.MockStreamableHTTPClientTransport,
  isInitializeRequest: mocks.isInitializeRequest,
  isJSONRPCRequest: mocks.isJSONRPCRequest
}));

import { startMcpStdioBridge } from '../packages/protocol-mcp/src/stdio-bridge.js';

const { MockStdioServerTransport, MockStreamableHTTPClientTransport } = mocks;

const options = () => ({
  endpoint: new URL('http://127.0.0.1:4173/mcp/plugins/00000000-0000-0000-0000-000000000000'),
  requestInit: {},
  fetch: vi.fn() as unknown as typeof globalThis.fetch
});

const started = async (extra: { signal?: AbortSignal } = {}) => {
  await startMcpStdioBridge({ ...options(), ...extra });
  return {
    local: MockStdioServerTransport.latest!,
    remote: MockStreamableHTTPClientTransport.latest!
  };
};

const tick = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
};

describe('MCP stdio bridge lifecycle', () => {
  beforeEach(() => {
    MockStdioServerTransport.latest = null;
    MockStreamableHTTPClientTransport.latest = null;
    MockStreamableHTTPClientTransport.failStart = false;
  });

  it('starts both transports', async () => {
    const { local, remote } = await started();
    expect(remote.start).toHaveBeenCalledTimes(1);
    expect(local.start).toHaveBeenCalledTimes(1);
  });

  it('closes both sides when the remote transport closes', async () => {
    const { local, remote } = await started();
    expect(remote.onclose).toBeTypeOf('function');
    remote.onclose!();
    expect(local.close).toHaveBeenCalledTimes(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('closes both sides when the remote transport reports an error', async () => {
    const { local, remote } = await started();
    expect(remote.onerror).toBeTypeOf('function');
    remote.onerror!(Error('SSE stream ended'));
    expect(local.close).toHaveBeenCalledTimes(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('closes the remote when the local stdio transport closes', async () => {
    const { local, remote } = await started();
    local.onclose!();
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('does not recurse between the two close handlers', async () => {
    const { local, remote } = await started();
    local.close.mockImplementation(async () => {
      remote.onclose?.();
    });
    remote.close.mockImplementation(async () => {
      local.onclose?.();
    });
    remote.onclose!();
    await tick();
    expect(local.close).toHaveBeenCalledTimes(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('closes both sides on abort', async () => {
    const controller = new AbortController();
    const { local, remote } = await started({ signal: controller.signal });
    controller.abort();
    expect(local.close).toHaveBeenCalledTimes(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('does not start when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const { local, remote } = await started({ signal: controller.signal });
    expect(remote.start).not.toHaveBeenCalled();
    expect(local.start).not.toHaveBeenCalled();
    expect(local.close).toHaveBeenCalledTimes(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('closes the bridge when forwarding a remote message to stdio fails', async () => {
    const { local, remote } = await started();
    local.send.mockRejectedValueOnce(Error('stdin closed'));
    remote.onmessage!({ jsonrpc: '2.0', id: 1, result: {} });
    await tick();
    expect(local.close).toHaveBeenCalledTimes(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });

  it('replies with a JSON-RPC error when the remote send fails', async () => {
    const { local, remote } = await started();
    remote.send.mockRejectedValueOnce(Error('offline'));
    local.onmessage!({ jsonrpc: '2.0', id: 7, method: 'tools/call' });
    await tick();
    expect(local.send).toHaveBeenCalledWith(
      expect.objectContaining({
        jsonrpc: '2.0',
        id: 7,
        error: expect.objectContaining({ code: -32603 })
      })
    );
  });

  it('does not leak an unhandled rejection when the error reply fails', async () => {
    const { local, remote } = await started();
    remote.send.mockRejectedValueOnce(Error('offline'));
    local.send.mockRejectedValueOnce(Error('stdin closed'));
    local.onmessage!({ jsonrpc: '2.0', id: 8, method: 'tools/call' });
    await tick();
    expect(local.send).toHaveBeenCalledTimes(1);
  });

  it('still closes both sides when starting a transport fails', async () => {
    MockStreamableHTTPClientTransport.failStart = true;
    await expect(startMcpStdioBridge(options())).rejects.toThrow('start failed');
    expect(MockStdioServerTransport.latest!.close).toHaveBeenCalledTimes(1);
    expect(MockStreamableHTTPClientTransport.latest!.close).toHaveBeenCalledTimes(1);
  });
});
