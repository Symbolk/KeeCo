import { type BoundPlugin } from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createPluginTarget } from '../../apps/api/src/plugin-execution.js';
import {
  AGENT,
  bindingOf,
  claimRun,
  digest,
  driveAgentRun,
  harnessPluginExecutor,
  LifecycleFailure,
  makeAuthority,
  PLUGIN,
  pluginAuthorityFixture,
  pluginToolCall,
  PRINCIPAL,
  refusalOf,
  submit
} from './fixtures.js';

// ---------------------------------------------------------------------------
// Round-5 item 2: current operation grants + the per-call operation bound
// ---------------------------------------------------------------------------

describe('execution-binding authority: current operation grants at dispatch (round-5 item 2)', () => {
  it('refuses an empty candidate resolution digest instead of omitting the pin', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      resolutionDigest: ''
    });
    expect(refusalOf(await submit(fixture, { agent: AGENT })).reason).toBe('missing_service');
  });

  it('seals the candidate resolution digest into the Run and refuses a different current resolution', async () => {
    const selected = digest(41);
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      resolutionDigest: selected
    });
    const accepted = await submit(fixture, { agent: AGENT });
    const binding = bindingOf(accepted);
    expect(binding.tools[0]?.plugin?.resolutionDigest).toBe(selected);
    const claim = await claimRun(fixture, { key: 'r5-resolution-drift-0001', agent: AGENT });
    expect(claim.run.binding?.tools[0]?.plugin?.resolutionDigest).toBe(selected);
    fixture.reGrant(['search.query'], undefined, digest(42));
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'plugin_operation_revoked'
    });
  });

  it('seals an exact package-provider source and refuses provider revision drift', async () => {
    const pluginKey = 'plugin-standard-mcp-component-001';
    const provider: NonNullable<BoundPlugin['provider']> = {
      definitionRevisionDigest: PLUGIN.definitionDigest,
      providerRevisionId: 'pvr_standardmcp001',
      providerRevisionDigest: digest(32),
      kind: 'package',
      protocol: 'mcp',
      sourceId: PLUGIN.installationId,
      sourceRevisionId: 'component-mcp-001',
      sourceRevisionDigest: digest(33),
      interfaceSchemaDigest: digest(34),
      policyDigest: digest(35)
    };
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      pluginKey,
      provider,
      executor: { ...harnessPluginExecutor([]), pluginKey }
    });
    const accepted = await submit(fixture, { agent: AGENT });
    const pin = bindingOf(accepted).tools[0]?.plugin;
    expect(pin).toMatchObject({
      installationId: PLUGIN.installationId,
      packageKey: PLUGIN.packageKey,
      provider
    });

    const claim = await claimRun(fixture, {
      key: 'r5-provider-drift-0001',
      agent: AGENT
    });
    fixture.reGrant(['search.query'], { ...provider, policyDigest: digest(36) });
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'plugin_operation_revoked'
    });
  });

  it('emptying the current grant after acceptance refuses dispatch — zero handler runs', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query']
    });
    const claim = await claimRun(fixture, { key: 'r5-revoke-0001', agent: AGENT });
    fixture.reGrant([]);
    const verdict = await fixture.authority.revalidateForDispatch(claim);
    expect(verdict).toMatchObject({ ok: false, reason: 'plugin_operation_revoked' });

    // End-to-end: after revocation the ENTIRE binding refuses — no claim
    // dispatches (model calls included), the handler NEVER runs, and the run
    // fails closed instead of quietly narrowing to a plugin-free execution.
    const endToEnd = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      responses: [pluginToolCall('search.query'), { content: 'done after refusal', toolCalls: [] }]
    });
    const submitted = await endToEnd.service.submit(
      { idempotencyKey: 'r5-revoke-0002', prompt: 'hello' },
      { principal: PRINCIPAL, agent: AGENT }
    );
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    endToEnd.reGrant([]);
    await endToEnd.service.dispatchAll();
    const run = await endToEnd.store.getRun(submitted.run.id);
    expect(run?.status).toBe('failed');
    expect(endToEnd.pluginRuns).toEqual([]);
    // Zero model calls after revocation: the binding revalidates plugin facts
    // on EVERY claim, so even the model call refuses.
    expect(endToEnd.state.modelCalls).toEqual([]);
    expect(endToEnd.target.modelRequests).toEqual([]);
  });

  it('an agents-authority failure refuses dispatch (missing_service)', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query']
    });
    const claim = await claimRun(fixture, { key: 'r5-agentsfail-0001', agent: AGENT });
    fixture.state.releaseFailure = new LifecycleFailure('agent_surprise', 'lifecycle down');
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'missing_service'
    });
  });

  it('a model-emitted operation OUTSIDE the sealed set is refused — zero handler runs', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'], // fs.write exists on the executor but is not sealed
      responses: [
        pluginToolCall('fs.write'),
        { content: 'done after smuggling refusal', toolCalls: [] }
      ]
    });
    const result = await driveAgentRun(fixture, 'r5-smuggle-0001', {
      idempotencyKey: 'r5-smuggle-0001',
      prompt: 'hello',
      approvalMode: 'full_access'
    });
    expect(result.run.status).toBe('succeeded');
    // fs.write was callable on the executor and allowed by nobody — the
    // per-call operation bound refused it; the handler never ran.
    expect(fixture.pluginRuns).toEqual([]);
    const secondRequest = fixture.model?.requests[1];
    expect(secondRequest?.transcript.some((entry) => entry.role === 'tool')).toBe(true);
  });

  it('a LEGAL sealed operation really executes through the plugin target', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query', 'extra.op'],
      responses: [
        pluginToolCall('search.query'),
        { content: 'done after real execution', toolCalls: [] }
      ]
    });
    const result = await driveAgentRun(fixture, 'r5-legal-0001');
    expect(result.run.status).toBe('succeeded');
    expect(fixture.pluginRuns).toEqual([
      { operation: 'search.query', input: expect.objectContaining({ operation: 'search.query' }) }
    ]);
    expect(fixture.pluginRuns[0]?.input['query']).toBe('harness');
    // The real output was fed back to the model as the tool receipt.
    const secondRequest = fixture.model?.requests[1];
    const receipt = secondRequest?.transcript.find((entry) => entry.role === 'tool');
    expect(receipt ? JSON.stringify(receipt) : '').toContain('results');
  });

  it('a free-run registered plugin capability authorizes nothing (registration ≠ authorization)', async () => {
    const pluginRuns: { operation: string; input: Record<string, unknown> }[] = [];
    const pluginTarget = createPluginTarget([harnessPluginExecutor(pluginRuns)]);
    const fixture = makeAuthority({
      responses: [
        pluginToolCall('search.query'),
        { content: 'done free-run refusal', toolCalls: [] }
      ],
      extraTargets: [pluginTarget]
    });
    const submitted = await fixture.service.submit(
      {
        idempotencyKey: 'r5-freerun-0001',
        prompt: 'hello',
        tools: [`plugin.${PLUGIN.packageKey}`]
      },
      { principal: PRINCIPAL }
    );
    // The wire tool is DECLARED by a real target (the executor registers it),
    // but a free run has no release configuration to grant plugin operations:
    // the submission itself refuses — registration alone authorizes nothing.
    expect(submitted.outcome).toBe('refused');
    if (submitted.outcome === 'refused') {
      expect(submitted.reason).toBe('plugin_operation_revoked');
      expect(submitted.message).toContain('free run');
    }
    expect(pluginRuns).toEqual([]);
    expect(fixture.state.modelCalls).toEqual([]);
    expect(fixture.target.modelRequests).toEqual([]);
  });
});
