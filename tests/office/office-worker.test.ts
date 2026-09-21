import { describe, expect, test, afterAll } from 'vitest';
import { ComputeHost } from '../../packages/office/src/worker-host.js';
import { createPresentation } from '../../packages/office-kernel/src/create.js';

const hosts: ComputeHost[] = [];
function makeHost(options?: ConstructorParameters<typeof ComputeHost>[0]): ComputeHost {
  const host = new ComputeHost(options);
  hosts.push(host);
  return host;
}
afterAll(async () => {
  for (const host of hosts.splice(0)) await host.dispose();
});

describe('bounded compute worker host', () => {
  test('runs first-party kernel compute on a worker thread', async () => {
    const host = makeHost();
    const content = createPresentation('worker');
    const result = await host.run<{ metadata: { slides: unknown[] } }>({
      operation: 'inspect',
      content
    });
    expect(result.metadata.slides.length).toBeGreaterThan(0);
  });

  test('a hanging compute is terminated at its deadline and cannot report late', async () => {
    const host = makeHost({ computeTimeoutMs: 120 });
    await expect(host.run({ operation: '__spin', spinMs: 60_000 })).rejects.toThrow(/time budget/);
    // The worker actually exited: the next compute still works.
    const again = await host.run<{ metadata: { slides: unknown[] } }>({
      operation: 'inspect',
      content: createPresentation('after spin')
    });
    expect(again.metadata.slides.length).toBeGreaterThan(0);
  });

  test('an aborted compute is terminated, not left running', async () => {
    const host = makeHost({ computeTimeoutMs: 30_000 });
    const controller = new AbortController();
    const job = host.run({ operation: '__spin', spinMs: 30_000 }, controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(job).rejects.toThrow(/aborted/);
  });

  test('dispose drains the queue and rejects later runs', async () => {
    const host = makeHost();
    await host.dispose();
    await expect(
      host.run({ operation: 'inspect', content: createPresentation('x') })
    ).rejects.toThrow(/disposed/);
    await expect(host.dispose()).resolves.toBeUndefined(); // double dispose is safe
  });

  test('the queue is bounded: overflow rejects instead of growing forever', async () => {
    const host = makeHost({ maxWorkers: 1, queueLimit: 1, computeTimeoutMs: 5_000 });
    const content = createPresentation('queue');
    const first = host.run({ operation: 'inspect', content });
    const second = host.run({ operation: 'inspect', content });
    const third = host.run({ operation: 'inspect', content }).catch((error: Error) => error);
    const thirdResult = (await third) as Error;
    expect(String(thirdResult.message ?? thirdResult)).toMatch(/queue is full/);
    await Promise.all([first, second]).catch(() => undefined);
  });
});
