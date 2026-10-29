import { expect, it } from 'vitest';
import { AgentRunBridge, HarnessBootstrap, sessionPluginComposition } from '@keeco/execution-plane';
import type { ExecutionBinding, ExecutionTarget } from '@keeco/agent-runtime';
import type { ToolRuntime } from '@keeco/harness/runtime/tools';
import { assembleContextFor } from '@keeco/harness/runtime/agent';
import {
  FixtureSessionTable,
  MemoryRunLedger,
  createMemoryPersistencePlugin,
  fixtureResolver
} from './fixtures/dsh-run-path/helpers.js';

it('mounts original composed plugins in one Agent Cordis scope and releases them without leaking to siblings', async () => {
  const table = new FixtureSessionTable();
  const ledger = new MemoryRunLedger({ table });
  ledger.seedRun('selected');
  ledger.seedRun('other');
  const host = new HarnessBootstrap({ role: 'api', ownerId: 'composition-test' });
  const generation = await host.mount({
    role: 'api',
    ownerId: 'composition-test',
    publicationId: 'publication',
    entries: [{ id: 'persistence', name: 'persistence' }],
    moduleResolver: fixtureResolver(
      new Map([['persistence', createMemoryPersistencePlugin('persistence', [], table)]])
    )
  });
  const capability = {
    id: 'fixture.compose',
    version: '1',
    sideEffect: 'none' as const,
    inputSchema: {
      type: 'object',
      properties: { operation: { type: 'string', enum: ['read', 'write'] } },
      required: ['operation']
    }
  };
  const target = {
    id: 'fixture',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (id: string) => [capability.id, 'agent.capabilities'].includes(id),
    execute: async () => {
      throw Error('not invoked');
    },
    describeCapability: (id: string) =>
      id === capability.id
        ? capability
        : id === 'agent.capabilities'
          ? { ...capability, id, inputSchema: { type: 'object', properties: {} } }
          : null
  } as ExecutionTarget;
  const binding = {
    bindingId: 'run-composition',
    pluginComposition: [
      {
        selection: {
          cordis: { sourceNamespace: 'fixture', packageKey: 'renamable-plugin' },
          operations: ['fixture.compose#read']
        },
        version: '1',
        entry: { id: 'plugin', name: 'plugin' },
        provide: [],
        inject: ['sessionCapabilities']
      }
    ],
    tools: [
      { capability: 'agent.capabilities', capabilityVersion: '1', plugin: null, operations: [] },
      {
        capability: capability.id,
        capabilityVersion: capability.version,
        plugin: null,
        operations: ['read'],
        cordis: {
          sourceNamespace: 'fixture',
          packageKey: 'renamable-plugin',
          version: '1',
          selectionOperations: ['fixture.compose#read']
        }
      }
    ]
  } as unknown as ExecutionBinding;
  const bridge = new AgentRunBridge(generation, ledger, undefined, undefined, (value) =>
    sessionPluginComposition(
      value,
      [target],
      async () => {
        throw Error('not invoked');
      },
      async () => ({
        id: 'plugin',
        name: 'plugin',
        plugin: {
          inject: ['sessionCapabilities'],
          apply(ctx) {
            (
              ctx.get('sessionCapabilities') as {
                register(
                  ctx: import('@keeco/cordis').Context,
                  ids: string[],
                  options?: { initiallyVisible: readonly string[] }
                ): void;
              }
            ).register(ctx, [capability.id], { initiallyVisible: [capability.id] });
          }
        }
      })
    )
  );
  const start = (id: string, selected: boolean) =>
    bridge.start({
      ownership: {
        tenantId: 'tenant',
        conversationId: id,
        runId: id,
        runtimeSessionId: id,
        publicationId: 'publication',
        generationId: generation.id,
        createdAt: new Date().toISOString()
      },
      agentOptions: { provider: 'unused', model: 'unused' },
      resume: false,
      ...(selected
        ? {
            sessionContext: {
              sessionId: id,
              policyRevision: 0,
              digest: id,
              sourceInputSeq: 0,
              sections: []
            },
            executionBinding: binding
          }
        : {})
    });
  try {
    const selected = await start('selected', true);
    const other = await start('other', false);
    const tools = generation.internalContext().get('tools') as ToolRuntime;
    expect(tools.schemas().map((tool) => tool.name)).not.toContain(capability.id);
    expect(tools.schemas(other.agent).map((tool) => tool.name)).not.toContain(capability.id);
    expect(
      tools.schemas(selected.agent).find((tool) => tool.name === capability.id)?.parameters
    ).toMatchObject({ properties: { operation: { enum: ['read'] } } });
    const selectedPrompt = await selected.agent.ctx.systemPrompt.assemble(
      assembleContextFor(selected.agent)
    );
    expect(selectedPrompt.tools.map((tool) => tool.name)).toContain(capability.id);
    const otherPrompt = await other.agent.ctx.systemPrompt.assemble(
      assembleContextFor(other.agent)
    );
    expect(otherPrompt.tools.map((tool) => tool.name)).not.toContain(capability.id);
    await bridge.dispose();
    expect(tools.schemas(selected.agent).map((tool) => tool.name)).not.toContain(capability.id);
  } finally {
    await bridge.dispose();
    await host.close();
  }
});
