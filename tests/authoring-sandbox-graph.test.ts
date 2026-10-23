import { expect, it } from 'vitest';
import {
  SandboxedGraphRuntime,
  compileGraphSource,
  GraphDriver,
  parseGraphValue,
  encodeGraphValue,
  graphObject
} from '@keeco/agent-runtime/graph';
import { creatorAgentSpec } from '@keeco/agent-creator';
import { newEntityId } from '@keeco/ids';

it.runIf(process.platform === 'darwin')(
  'runs the complete authored graph in the real OS sandbox, with the same graph results as host execution',
  async () => {
    const runtime = new SandboxedGraphRuntime();
    const spec = creatorAgentSpec({
      key: 'sandbox-check',
      content: {
        name: 'Sandbox',
        description: 'Isolated',
        instruction: 'echo',
        sandbox: true,
        pluginSelections: [],
        existingSkillIds: []
      },
      resources: {
        plugins: [],
        skills: [],
        model: {
          id: newEntityId(),
          catalogId: newEntityId(),
          revisionDigest: `sha256:${'a'.repeat(64)}`
        }
      },
      newSkills: []
    });
    const compiled = compileGraphSource(spec);
    if (!compiled.ok) throw new Error('compile');
    try {
      const driver = runtime.driver(compiled.plan, AbortSignal.timeout(60_000));
      const initial = {
        runId: newEntityId(),
        generation: 1,
        value: parseGraphValue('{"question":"hello"}')
      };
      let state = await driver.initial(initial);
      expect(state).toEqual(new GraphDriver(compiled.plan).initial(initial));
      let requests = 0;
      for (let i = 0; i < 10 && state.status === 'running'; i++) {
        state = (await driver.advance(state)).state;
        for (const request of await driver.pendingRequests(state)) {
          requests++;
          expect(request.node.kind).toBe('AgentStep');
          state = (
            await driver.accept(state, {
              key: request.key,
              runId: request.runId,
              generation: request.generation,
              planDigest: request.planDigest,
              outcome: 'succeeded',
              port: 'success',
              outputs: graphObject([
                ['response', parseGraphValue('{"text":"hello","tool_calls":[]}')]
              ])
            })
          ).state;
        }
      }
      expect(requests).toBe(1);
      expect(state.status).toBe('succeeded');
      expect(encodeGraphValue(state.output!)).toBe('{"answer":"hello"}');
    } finally {
      await runtime.close();
    }
  },
  65_000
);
