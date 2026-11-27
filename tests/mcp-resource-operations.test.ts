import { describe, expect, it } from 'vitest';
import {
  MCP_RESOURCE_LIST_OPERATION,
  MCP_RESOURCE_READ_OPERATION,
  createMcpPluginExecutor,
  describeMcpPluginCapability
} from '../packages/protocol-mcp/src/executor';

const principal = {
  tenantId: 'tenant',
  workspaceId: 'workspace',
  subjectKind: 'user',
  subjectId: 'user',
  source: 'trusted-local'
};
const component = {
  packageKey: 'pkg',
  componentId: 'component',
  installationId: 'install',
  controlVersion: 1,
  packageDigest: 'digest',
  principal,
  tools: [{ name: 'echo', capabilityId: 'c', description: '', inputSchema: { type: 'object' } }]
};
const invocation = { principal } as never;
const installation = {
  packageKey: 'pkg',
  installationId: 'install',
  installationControlVersion: 1,
  packageDigest: 'digest'
} as never;

function ownerStub(overrides: Record<string, unknown> = {}) {
  return {
    readyComponents: () => [component],
    listResources: async () => [
      { uri: 'fixture://doc/one', name: 'One', description: 'first', mimeType: 'text/plain' }
    ],
    listResourceTemplates: async () => [
      { uriTemplate: 'fixture://doc/{id}', name: 'Doc', description: 'by id' }
    ],
    readResource: async (_invocation: unknown, _component: string, uri: string) => [
      { uri, mimeType: 'text/plain', text: 'resource one' }
    ],
    call: async () => {
      throw new Error('tools/call must not run for a resource operation');
    },
    resumeSuspended: async () => undefined,
    close: async () => undefined,
    ...overrides
  };
}

function context(operation: string, args: Record<string, unknown>) {
  return { invocation, installation, input: { operation, arguments: args } } as never;
}

describe('MCP resource operations', () => {
  it('advertises resource.list and resource.read next to the server tool catalog', () => {
    const capability = describeMcpPluginCapability(component as never);
    const operation = (
      capability.inputSchema as {
        properties: { operation: { enum: string[]; description: string } };
      }
    ).properties.operation;
    expect(operation.enum).toEqual([
      'echo',
      MCP_RESOURCE_LIST_OPERATION,
      MCP_RESOURCE_READ_OPERATION
    ]);
    expect(operation.description).toContain('resource.read');
  });

  it('lists resources and templates through the owner', async () => {
    const runtime = createMcpPluginExecutor({ owner: ownerStub() as never, pluginKey: 'pkg' });
    const list = runtime.executor.operations.find(
      (operation) => operation.name === MCP_RESOURCE_LIST_OPERATION
    );
    expect(list).toBeTruthy();
    await expect(list!.handler(context(MCP_RESOURCE_LIST_OPERATION, {}))).resolves.toEqual({
      result: {
        resources: [
          { uri: 'fixture://doc/one', name: 'One', description: 'first', mimeType: 'text/plain' }
        ],
        templates: [{ uriTemplate: 'fixture://doc/{id}', name: 'Doc', description: 'by id' }]
      }
    });
  });

  it('reads one resource by uri and refuses a malformed argument', async () => {
    const runtime = createMcpPluginExecutor({ owner: ownerStub() as never, pluginKey: 'pkg' });
    const read = runtime.executor.operations.find(
      (operation) => operation.name === MCP_RESOURCE_READ_OPERATION
    );
    expect(read).toBeTruthy();
    await expect(
      read!.handler(context(MCP_RESOURCE_READ_OPERATION, { uri: 'fixture://doc/one' }))
    ).resolves.toEqual({
      result: {
        contents: [{ uri: 'fixture://doc/one', mimeType: 'text/plain', text: 'resource one' }]
      }
    });
    await expect(read!.handler(context(MCP_RESOURCE_READ_OPERATION, { uri: 1 }))).rejects.toThrow(
      'mcp_resource_arguments_invalid'
    );
    await expect(
      read!.handler(context(MCP_RESOURCE_READ_OPERATION, { uri: 'x', extra: true }))
    ).rejects.toThrow('mcp_resource_arguments_invalid');
  });

  it('refuses resource.list arguments, matching its (arguments: {}) contract', async () => {
    const runtime = createMcpPluginExecutor({ owner: ownerStub() as never, pluginKey: 'pkg' });
    const list = runtime.executor.operations.find(
      (operation) => operation.name === MCP_RESOURCE_LIST_OPERATION
    );
    // `resource.read` enforces its shape strictly; `resource.list` must too.
    await expect(
      list!.handler(context(MCP_RESOURCE_LIST_OPERATION, { uri: 'fixture://doc/one' }))
    ).rejects.toThrow('mcp_resource_arguments_invalid');
  });

  it('keeps the resource operations when a served component exposes no tools', async () => {
    // A server can publish resources without any tool; the capability gate is the
    // ready binding, not the size of the tool list.
    const runtime = createMcpPluginExecutor({
      owner: ownerStub({ readyComponents: () => [{ ...component, tools: [] }] }) as never,
      pluginKey: 'pkg'
    });
    const names = runtime.executor.operations.map((operation) => operation.name);
    expect(names).toEqual([MCP_RESOURCE_LIST_OPERATION, MCP_RESOURCE_READ_OPERATION]);
    const list = runtime.executor.operations.find(
      (operation) => operation.name === MCP_RESOURCE_LIST_OPERATION
    );
    await expect(list!.handler(context(MCP_RESOURCE_LIST_OPERATION, {}))).resolves.toMatchObject({
      result: { resources: expect.any(Array) }
    });
  });

  it('maps a boundary refusal to the mcp_ prefix', async () => {
    const runtime = createMcpPluginExecutor({
      owner: ownerStub({
        listResources: async () => {
          throw Object.assign(new Error('nope'), {
            name: 'McpBoundaryError',
            code: 'not_authorized'
          });
        }
      }) as never,
      pluginKey: 'pkg'
    });
    const list = runtime.executor.operations.find(
      (operation) => operation.name === MCP_RESOURCE_LIST_OPERATION
    );
    await expect(list!.handler(context(MCP_RESOURCE_LIST_OPERATION, {}))).rejects.toThrow(
      'mcp_not_authorized'
    );
  });
});
