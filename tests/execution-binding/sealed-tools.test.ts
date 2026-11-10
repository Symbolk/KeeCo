import { describe, expect, it } from 'vitest';
import {
  AGENT,
  driveAgentRun,
  operationEnumOf,
  PLUGIN,
  pluginAuthorityFixture,
  PRINCIPAL
} from './fixtures.js';

// ---------------------------------------------------------------------------
// Round-5 item 1: the sealed tool surface reaches the model
// ---------------------------------------------------------------------------

describe('execution-binding authority: sealed tool surface reaches the model (round-5 item 1)', () => {
  it('two release configurations produce DIFFERENT model-facing tool specs', async () => {
    // Both submissions carry NO tools array: only the release configuration
    // differs. The same first-party executor declares all three operations.
    const narrow = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query', 'extra.op', 'fs.write'],
      responses: [{ content: 'narrow done', toolCalls: [] }]
    });
    const narrowResult = await driveAgentRun(narrow, 'r5-tools-narrow-0001');
    expect(narrowResult.run.status).toBe('succeeded');
    expect(narrow.model?.requests).toHaveLength(1);
    const narrowRequest = narrow.model?.requests[0];
    if (!narrowRequest) throw new Error('no captured model request');
    expect(narrowRequest.tools.map((tool) => tool.id)).toEqual([`plugin.${PLUGIN.packageKey}`]);
    expect(operationEnumOf(narrowRequest.tools[0])).toEqual(['search.query']);

    const wide = pluginAuthorityFixture({
      specOperations: ['search.query', 'extra.op'],
      grantOperations: ['search.query', 'extra.op', 'fs.write'],
      responses: [{ content: 'wide done', toolCalls: [] }]
    });
    const wideResult = await driveAgentRun(wide, 'r5-tools-wide-0001');
    expect(wideResult.run.status).toBe('succeeded');
    const wideRequest = wide.model?.requests[0];
    if (!wideRequest) throw new Error('no captured model request');
    expect(wideRequest.tools.map((tool) => tool.id)).toEqual([`plugin.${PLUGIN.packageKey}`]);
    expect(operationEnumOf(wideRequest.tools[0])).toEqual(['search.query', 'extra.op']);
    // fs.write stays sealed out of BOTH bindings even though the executor
    // declares it and the grant allows it — the release spec is the authority.
    expect(operationEnumOf(wideRequest.tools[0])).not.toContain('fs.write');
  });

  it('submission tools can never widen the sealed surface (unknown_capability)', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query']
    });
    const submitted = await fixture.service.submit(
      { idempotencyKey: 'r5-widen-0001', prompt: 'hello', tools: ['test.echo'] },
      { principal: PRINCIPAL, agent: AGENT }
    );
    expect(submitted.outcome).toBe('refused');
    if (submitted.outcome === 'refused') {
      expect(submitted.reason).toBe('unknown_capability');
      expect(submitted.message).toContain('test.echo');
    }
    expect(fixture.state.modelCalls).toEqual([]);
    expect(fixture.target.modelRequests).toEqual([]);
  });

  it('an explicit submission tool list narrows the published release surface', async () => {
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query']
    });
    const withoutPlugins = await fixture.service.submit(
      { idempotencyKey: 'r5-narrow-empty-0001', prompt: 'hello', tools: [] },
      { principal: PRINCIPAL, agent: AGENT }
    );
    if (withoutPlugins.outcome !== 'created') throw new Error(JSON.stringify(withoutPlugins));
    expect(withoutPlugins.run.binding?.tools).toEqual([]);

    const withPublishedPlugin = await fixture.service.submit(
      {
        idempotencyKey: 'r5-narrow-plugin-0001',
        prompt: 'hello',
        tools: [`plugin.${PLUGIN.packageKey}`]
      },
      { principal: PRINCIPAL, agent: AGENT }
    );
    if (withPublishedPlugin.outcome !== 'created')
      throw new Error(JSON.stringify(withPublishedPlugin));
    expect(withPublishedPlugin.run.binding?.tools.map((tool) => tool.capability)).toEqual([
      `plugin.${PLUGIN.packageKey}`
    ]);
  });

  it('recovery re-dispatches the SAME sealed toolset after a worker crash', async () => {
    const clock = { now: new Date('2026-09-19T00:00:00.000Z') };
    const fixture = pluginAuthorityFixture({
      specOperations: ['search.query'],
      grantOperations: ['search.query'],
      responses: [{ content: 'recovered answer', toolCalls: [] }],
      now: () => clock.now
    });
    const submitted = await fixture.service.submit(
      { idempotencyKey: 'r5-recover-0001', prompt: 'hello' },
      { principal: PRINCIPAL, agent: AGENT }
    );
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    // A worker claims the model call and dies before executing.
    const deadClaim = await fixture.store.claimDispatch({
      workerId: 'w-dead',
      leaseTtlMs: 60_000,
      now: clock.now,
      selectTarget: () => ({ id: 'harness-target', kind: 'local-trusted' })
    });
    expect(deadClaim).not.toBeNull();
    clock.now = new Date(clock.now.getTime() + 61_000);
    const recovered = await fixture.service.recover();
    expect(recovered).toBeGreaterThan(0);
    await fixture.service.dispatchAll();
    const run = await fixture.store.getRun(submitted.run.id);
    expect(run?.status).toBe('succeeded');
    expect(run?.output).toBe('recovered answer');
    // The post-recovery model call carries the sealed tool surface verbatim.
    const request = fixture.model?.requests.at(-1);
    if (!request) throw new Error('no model request after recovery');
    expect(request.tools.map((tool) => tool.id)).toEqual([`plugin.${PLUGIN.packageKey}`]);
    expect(operationEnumOf(request.tools[0])).toEqual(['search.query']);
  });
});
