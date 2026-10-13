import { deferred } from './helpers/resource-deferred.js';
import { it, expect } from 'vitest';
import { Context } from '@keeco/cordis';
it('activates the latest config after updates during asynchronous loading', async () => {
  const root = new Context(),
    entered = deferred<void>(),
    release = deferred<void>();
  const seen: number[] = [];
  const fiber = root.plugin(
    async (_ctx, config: { value: number }) => {
      seen.push(config.value);
      if (config.value === 1) {
        entered.resolve();
        await release.promise;
      }
    },
    { value: 1 }
  );
  await entered.promise;
  fiber.update({ value: 2 });
  fiber.update({ value: 3 });
  release.resolve();
  await fiber.await();
  expect(seen).toEqual([1, 3]);
  expect(fiber.config.value).toBe(3);
  await root.fiber.dispose();
});
it('releases update hooks and dynamic event buckets across 1000 restarts', async () => {
  const root = new Context();
  const fiber = root.plugin(
    (ctx, config: { iteration: number }) => {
      ctx.on('internal/update', (_config, _save, next) => next());
      (ctx.on as unknown as (name: string, callback: () => void) => void)(
        'temporary-' + config.iteration,
        () => {}
      );
    },
    { iteration: 0 }
  );
  await fiber.await();
  for (let i = 1; i <= 1000; i++) {
    await fiber.update({ iteration: i });
    await fiber.await();
  }
  expect([...fiber._hooks['internal/update']!]).toHaveLength(1);
  expect(
    Object.keys(root.events._hooks).filter((key) => key.startsWith('temporary-'))
  ).toHaveLength(1);
  await fiber.dispose();
  expect(
    Object.keys(root.events._hooks).filter((key) => key.startsWith('temporary-'))
  ).toHaveLength(0);
  await root.fiber.dispose();
});
it('rejects repeated next without running the terminal twice', async () => {
  const root = new Context();
  let calls = 0;
  (root.on as unknown as (name: string, callback: (next: () => void) => void) => void)(
    'chain',
    (next: () => void) => {
      next();
      next();
    }
  );
  expect(() =>
    (root.waterfall as unknown as (name: string, next: () => void) => void)('chain', () => calls++)
  ).toThrow('already called');
  expect(calls).toBe(1);
  await root.fiber.dispose();
});
