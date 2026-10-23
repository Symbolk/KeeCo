import { localizedText } from '@keeco/contracts';
import { expect, it, vi } from 'vitest';
import { InMemoryRunStore } from '@keeco/agent-runtime';
import { NativeAgentTools } from '@keeco/execution-plane';
import { agentRuntimeTools } from '@keeco/plugins/builtin/sessions';
import {
  CapabilityPermissions,
  permissionDigest,
  type CapabilityPermissionStorage
} from '@keeco/execution-plane';
import type { SystemCapability } from '../packages/execution-plane/src/system-capability-catalog.js';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture() {
  const { run } = await evidenceFixture();
  const definitions: SystemCapability[] = ['project.files.read', 'files.read'].map((id) => ({
    id,
    capability: id,
    title: id,
    description: 'read files',
    domain: '文件',
    registered: true,
    sideEffect: 'none',
    schema: { type: 'object' }
  }));
  run.binding = {
    ...run.binding!,
    tools: definitions.map(({ id }) => ({
      capability: id,
      capabilityVersion: '1.0.0',
      plugin: null,
      operations: []
    }))
  };
  const enabled = new Set(['project.files.read']);
  let blocked = false;
  const storage: CapabilityPermissionStorage = {
    identity: vi.fn(async () => ({
      accountId: 'account',
      contexts: [
        {
          id: 'owner',
          tenantId: 'tenant',
          name: 'test',
          kind: 'organization' as const,
          state: 'active' as const,
          requiresEnterpriseAuthentication: false
        }
      ]
    })),
    settings: vi.fn(async (_account: string, ids: string[]) =>
      ids.map((id) => ({
        capability: id,
        enabled: enabled.has(id),
        revision: 1,
        authorization_scope: {
          contextIds: ['owner'],
          definitionDigest: permissionDigest({ type: 'object' })
        }
      }))
    ),
    policies: vi.fn(async (ids: string[]) =>
      ids.map((id) => ({
        capability: id,
        tenant_id: 'tenant',
        allow_use: !blocked,
        allow_delegation: true,
        allow_persistent: true
      }))
    ),
    updateSettings: vi.fn(),
    executors: vi.fn(),
    list: vi.fn(),
    getRun: vi.fn()
  };
  const permissions = new CapabilityPermissions(storage, () => definitions);
  const native = new NativeAgentTools({ store: new InMemoryRunStore(), permissions });
  const tool = agentRuntimeTools({ store: {} as never, catalog: native }).find(
    (tool) => tool.id === 'agent.capabilities'
  )!;
  const discover = (input: object) =>
    tool.run(tool.schema.parse(input), run, undefined, {
      callId: 'discovery',
      toolCatalog: definitions.map(({ id, description, schema }) => ({
        id,
        description: localizedText(description),
        inputSchema: schema
      }))
    });
  return {
    run,
    definitions,
    enabled,
    storage,
    permissions,
    native,
    discover,
    block: () => {
      blocked = true;
    }
  };
}

it('filters disabled results before search ranking and exact-name loading, including the inventory', async () => {
  const f = await fixture();
  try {
    expect(await f.discover({ query: 'read files', limit: 1 })).toMatchObject({
      loadedTools: ['project.files.read'],
      hasMore: false
    });
    expect(f.storage.identity).toHaveBeenCalledTimes(1);
    expect(f.storage.settings).toHaveBeenCalledTimes(1);
    await expect(f.discover({ names: ['files.read'] })).rejects.toThrow('Only tools approved');
    expect(await f.discover({})).toEqual({
      tools: [{ id: 'project.files.read', version: '1.0.0' }]
    });
    f.enabled.delete('project.files.read');
    expect(await f.discover({ query: 'read files' })).toMatchObject({ loadedTools: [] });
    expect(
      await f.permissions.offer(f.run, 'project.files.read', { path: 'README.md' })
    ).toBeNull();
  } finally {
    await f.native.close();
  }
});

it.each(['policy', 'contract', 'tenant'] as const)(
  'uses the execution offer rules for %s changes',
  async (change) => {
    const f = await fixture();
    try {
      expect(await f.permissions.discoverable(f.run, ['project.files.read'])).toEqual(
        new Set(['project.files.read'])
      );
      if (change === 'policy') f.block();
      if (change === 'contract')
        f.definitions[0]!.schema = { type: 'object', required: ['newContract'] };
      if (change === 'tenant') f.definitions[0]!.tenantId = 'other-tenant';
      expect(await f.permissions.discoverable(f.run, ['project.files.read'])).toEqual(new Set());
      expect(
        await f.permissions.offer(f.run, 'project.files.read', { path: 'README.md' })
      ).toBeNull();
    } finally {
      await f.native.close();
    }
  }
);
