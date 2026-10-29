import type { RunRecord, AgentPinAuthority } from '@keeco/agent-runtime';
import {
  NativeGraphExecutionPort,
  type WorkflowExecutionRecord,
  type WorkflowGraphArtifactPort
} from '@keeco/execution-plane';
import { parseGraphValue, type GraphNodeRequest } from '@keeco/agent-runtime/graph';
import { describe, it, expect } from 'vitest';

// Call-intent metadata contract only: no executor, model response or model invocation.
const artifactMetadata = (
  overrides: Partial<WorkflowGraphArtifactPort> = {}
): WorkflowGraphArtifactPort => ({
  execution: async () =>
    ({
      tenantId: 't',
      workflowId: 'w',
      runtimeAuthority: 'debug',
      runtimeRevisionId: 'r'
    }) as WorkflowExecutionRecord,
  sealedSpec: async () => null,
  pluginDigest: async () => 'sealed-resolution',
  agentPluginDigest: async () => undefined,
  agentDebugPluginDigest: async () => undefined,
  ...overrides
});

describe('CR06 exact workflow tool resolution selection', () => {
  it.each(['PluginCall', 'DocumentOperation'])(
    'selects the sealed provider and preserves the %s wire input',
    async (kind) => {
      const definitionDigest = 'sha256:' + 'a'.repeat(64);
      const graph = new NativeGraphExecutionPort({
        interactions: { poll: async () => null },
        artifacts: artifactMetadata(),
        agentPins: null
      });
      graph.load = async () => ({
        plan: {
          definition: {
            pluginBindings: [{ id: 'binding', pluginDependencyId: 'dep' }],
            dependencyRequirements: [{ id: 'dep', revisionDigest: definitionDigest }]
          }
        } as never,
        input: parseGraphValue('{}')
      });
      const request = {
        node: {
          id: 'tool',
          kind,
          inputs: [{ name: 'request', schemaRef: '#/schemas/Request' }],
          config:
            kind === 'PluginCall'
              ? { pluginCall: { pluginBindingId: 'binding', operation: 'write' } }
              : {
                  enterpriseAction: {
                    setupMode: 'extension',
                    pluginBindingId: 'binding',
                    operation: 'write'
                  }
                }
        },
        input: parseGraphValue(
          kind === 'PluginCall' ? '{"key":"value"}' : '{"request":{"key":"value"}}'
        )
      } as GraphNodeRequest;
      const tool = (resolutionDigest: string, capability: string) => ({
        capability,
        capabilityVersion: '1.0.0',
        operations: ['write'],
        plugin: { resolutionDigest, provider: { definitionRevisionDigest: definitionDigest } }
      });
      const run = {
        id: 'run',
        tenantId: 't',
        idempotencyKey: 'workflow:e',
        binding: {
          tools: [
            tool('other-resolution', 'wrong-provider'),
            tool('sealed-resolution', 'sealed-provider')
          ]
        }
      } as unknown as RunRecord;
      expect(await graph.prepare(request, run)).toMatchObject({
        capabilityId: 'sealed-provider',
        input: { key: 'value', operation: 'write' }
      });
      const revoked = {
        ...run,
        binding: { ...run.binding, tools: [tool('other-resolution', 'wrong-provider')] }
      } as unknown as RunRecord;
      await expect(graph.prepare(request, revoked)).rejects.toMatchObject({
        code: 'plugin_operation_revoked'
      });
    }
  );
  it('graph Agent bindings sharing one dependency still select by the exact binding id', async () => {
    const definitionDigest = 'sha256:' + 'a'.repeat(64);
    let selected: unknown[] = [];
    const graph = new NativeGraphExecutionPort({
      interactions: { poll: async () => null },
      artifacts: artifactMetadata({
        agentPluginDigest: async (input) => {
          selected = [input.tenantId, input.candidateId, input.bindingId, input.resolutionDigests];
          return 'second';
        }
      }),
      agentPins: {
        async resolveInstalledRelease() {
          return {
            candidate: { id: 'candidate' },
            configuration: {
              plugins: [
                { dependencyId: 'dep', resolutionDigest: 'first' },
                { dependencyId: 'dep', resolutionDigest: 'second' }
              ]
            }
          };
        }
      } as unknown as AgentPinAuthority
    });
    graph.load = async () => ({
      plan: {
        definition: {
          pluginBindings: [{ id: 'second-binding', pluginDependencyId: 'dep' }],
          dependencyRequirements: [{ id: 'dep', revisionDigest: definitionDigest }]
        }
      } as never,
      input: parseGraphValue('{}')
    });
    const request = {
      node: {
        id: 'tool',
        kind: 'PluginCall',
        config: { pluginCall: { pluginBindingId: 'second-binding', operation: 'write' } }
      },
      input: parseGraphValue('{}')
    } as GraphNodeRequest;
    const run = {
      id: 'run',
      tenantId: 't',
      idempotencyKey: 'agent:e',
      binding: {
        agent: { agentId: 'agent' },
        tools: ['first', 'second'].map((id) => ({
          capability: id,
          capabilityVersion: '1.0.0',
          operations: ['write'],
          plugin: { resolutionDigest: id, provider: { definitionRevisionDigest: definitionDigest } }
        }))
      }
    } as unknown as RunRecord;
    expect(await graph.prepare(request, run)).toMatchObject({ capabilityId: 'second' });
    expect(selected).toEqual(['t', 'candidate', 'second-binding', ['first', 'second']]);
  });
});
