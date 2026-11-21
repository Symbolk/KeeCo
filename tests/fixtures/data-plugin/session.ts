import { approveFixtureTools } from '../../helpers/fixture-tool-approval.js';
import { AgentRunBridge, HarnessBootstrap, sessionPluginComposition } from '@keeco/execution-plane';
import { type ExecutionBinding, type RunRecord } from '@keeco/agent-runtime';
import type { ToolRuntime } from '@keeco/harness/runtime/tools';
import type { TrustedServiceOwner, TrustedServicePin } from '@keeco/plugin-platform';
import { createDataQueryTarget } from '../../../packages/plugins/src/modules/data/target.js';
import { dataSessionRegistration } from '../../../packages/plugins/src/modules/data/session.js';
import {
  FixtureSessionTable,
  MemoryRunLedger,
  createMemoryPersistencePlugin,
  fixtureResolver
} from '../dsh-run-path/helpers.js';

/** Actual Harness + session composition + existing native target bridge. Only the session ledger is a fixture. */
export async function sessionRunner(owner: () => TrustedServiceOwner) {
  const table = new FixtureSessionTable(),
    ledger = new MemoryRunLedger({ table });
  const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'data-g0' });
  const generation = await bootstrap.mount({
    role: 'api',
    ownerId: 'data-g0',
    publicationId: 'data-g0',
    entries: [{ id: 'persistence', name: 'persistence' }],
    moduleResolver: fixtureResolver(
      new Map([['persistence', createMemoryPersistencePlugin('persistence', [], table)]])
    )
  });
  approveFixtureTools(generation.internalContext(), 'data.query');
  const runs = new Map<string, RunRecord>(),
    pins = new Map<string, TrustedServicePin>();
  const target = createDataQueryTarget({
    owner,
    runs: { getRun: async (id) => runs.get(id) ?? null }
  });
  const bridge = new AgentRunBridge(generation, ledger, undefined, undefined, (binding) =>
    sessionPluginComposition(
      binding,
      [target],
      async (input) => {
        const run = runs.get(input.runtimeSessionId!);
        if (!run) throw new Error('run_missing');
        return run;
      },
      async (entry) => {
        const pin = [...pins.values()].find(
          (p) => dataSessionRegistration(p).name === entry.entry.name
        );
        if (!pin) throw new Error('pin_missing');
        return dataSessionRegistration(pin);
      }
    )
  );
  return {
    async start(pin: TrustedServicePin) {
      pins.set(pin.runId, pin);
      ledger.seedRun(pin.runId);
      const registration = dataSessionRegistration(pin),
        selection = {
          cordis: {
            sourceNamespace: 'keeco.trusted-service',
            packageKey: pin.context.component.name
          },
          operations: ['data.query#query']
        };
      const binding = {
        bindingId: pin.id,
        closureDigest: pin.context.revisionDigest,
        model: null,
        agent: null,
        principal: {
          tenantId: pin.actor.tenantId,
          workspaceId: 'local',
          subject: { id: pin.actor.subjectId, kind: pin.actor.subjectKind },
          source: 'trusted-local'
        },
        tools: [
          {
            capability: 'data.query',
            capabilityVersion: '1.0.0',
            plugin: null,
            operations: ['query'],
            cordis: {
              ...selection.cordis,
              version: pin.context.revisionDigest,
              selectionOperations: selection.operations
            }
          }
        ],
        pluginComposition: [
          {
            selection,
            version: pin.context.revisionDigest,
            entry: { id: registration.id, name: registration.name },
            provide: [],
            inject: ['sessionCapabilities']
          }
        ]
      } as unknown as ExecutionBinding;
      runs.set(pin.runId, {
        id: pin.runId,
        tenantId: pin.actor.tenantId,
        workspaceId: 'local',
        leaseGeneration: 1,
        status: 'running',
        binding
      } as RunRecord);
      const run = await bridge.start({
        ownership: {
          tenantId: pin.actor.tenantId,
          conversationId: pin.runId,
          runId: pin.runId,
          runtimeSessionId: pin.runId,
          publicationId: 'data-g0',
          generationId: generation.id,
          createdAt: new Date().toISOString()
        },
        agentOptions: { provider: 'unused', model: 'unused' },
        resume: false,
        executionBinding: binding
      });
      const tools = generation.internalContext().get('tools') as ToolRuntime;
      let count = 0;
      return {
        schemas: () => tools.schemas(run.agent),
        execute: () =>
          tools.execute({
            callId: `${pin.runId}:query-${++count}` as never,
            name: 'data.query',
            arguments: { question: 'What is the result?' },
            agent: run.agent,
            signal: AbortSignal.timeout(2000)
          })
      };
    },
    async close() {
      await bridge.dispose();
      await bootstrap.close();
    }
  };
}
