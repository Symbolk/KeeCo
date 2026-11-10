import { Context } from '@keeco/cordis';
import { describe, expect, it } from 'vitest';
import {
  InMemoryRunStore,
  LocalTrustedTarget,
  defaultAgentDriver,
  type ModelClient
} from '@keeco/agent-runtime';
import { createAgentDriverPlugin, createAgentRunPlugin } from '@keeco/execution-plane';

const scope = { tenantId: 'local', workspaceId: 'default' };
describe('Cordis owns the native Agent service', () => {
  it('injects a replacement strategy through the official service dependency', async () => {
    const ctx = new Context();
    const driver = ctx.plugin(
      createAgentDriverPlugin({
        ...defaultAgentDriver,
        id: 'replacement',
        next: () => ({ action: 'complete', output: 'from plugin' })
      })
    );
    await driver;
    const store = new InMemoryRunStore();
    const execution = ctx.plugin(
      createAgentRunPlugin({ store, scope, authority: 'test', targets: [] })
    );
    await execution;
    const host = ctx.agentRuns;
    const submitted = await host.runs.submit({
      idempotencyKey: 'plugin-strategy',
      prompt: 'hello'
    });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    expect((await store.getRun(submitted.run.id))?.output).toBe('from plugin');
    await execution.dispose();
    expect(host.released).toBe(true);
    await driver.dispose();
  });

  it('aborts owned model IO and waits for it before confirming release', async () => {
    const ctx = new Context();
    const driver = ctx.plugin(createAgentDriverPlugin());
    await driver;
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    let aborted = false;
    const model: ModelClient = {
      id: 'blocked',
      async generate(request) {
        signalStarted();
        return new Promise((_resolve, reject) => {
          request.signal!.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(request.signal!.reason);
            },
            { once: true }
          );
        });
      }
    };
    const store = new InMemoryRunStore();
    const execution = ctx.plugin(
      createAgentRunPlugin({
        store,
        scope,
        authority: 'test',
        targets: [new LocalTrustedTarget(model, [])]
      })
    );
    await execution;
    const host = ctx.agentRuns;
    await host.runs.submit({ idempotencyKey: 'plugin-release', prompt: 'wait' });
    const dispatch = host.runs.dispatchAll();
    await started;
    await execution.dispose();
    await dispatch;
    expect(aborted).toBe(true);
    expect(host.released).toBe(true);
    expect(await host.runs.dispatchAll()).toBe(0);
    await driver.dispose();
  });
});
