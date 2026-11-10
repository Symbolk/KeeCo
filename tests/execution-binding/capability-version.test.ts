import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  bindingOf,
  driveAgentRun,
  operationEnumOf,
  PLUGIN,
  pluginAuthorityFixture,
  submit
} from './fixtures.js';

// ---------------------------------------------------------------------------
// Round-5 item 3: capabilityVersion comes from the admitted target declaration
// ---------------------------------------------------------------------------

describe('execution-binding authority: capabilityVersion is the target declaration (round-5 item 3)', () => {
  it('seals the DECLARED version while the package pin keeps its own packageVersion', async () => {
    // Deliberately different versions: executor declares 9.9.9, the package
    // pin is 1.4.2 (and the round-4-adapted test above seals 0.0.1 the same
    // way — two declarations, two seals, never the package version).
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      executorVersion: '9.9.9'
    });
    const binding = bindingOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    expect(binding.tools[0]?.capabilityVersion).toBe('9.9.9');
    expect(binding.tools[0]?.plugin?.packageVersion).toBe(PLUGIN.version);
  });

  it('the model-facing spec for a sealed plugin comes from the declaring target', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      responses: [{ content: 'done', toolCalls: [] }]
    });
    const result = await driveAgentRun(fixture, 'r5-version-0001');
    expect(result.run.status).toBe('succeeded');
    const spec = fixture.model?.requests[0]?.tools[0];
    expect(spec?.id).toBe(`plugin.${PLUGIN.packageKey}`);
    expect(spec?.description).toBe('Harness first-party plugin executor');
    // The merged schema advertises the operation argument.
    expect(operationEnumOf(spec)).toEqual(['search.query']);
  });
});
