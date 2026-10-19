import { Context } from '@keeco/cordis';
import { expect, it } from 'vitest';
import { openComposition } from '../packages/plugins/src/composition/mount.js';

it('projects market availability from actual Loader Fiber state', async () => {
  const context = new Context();
  const composition = openComposition(context, [
    { id: 'available', name: '@test/available' },
    { id: 'not-mounted', name: '@test/not-mounted' }
  ]);
  expect(composition.snapshot()).toEqual([
    { id: 'available', name: '@test/available', active: false },
    { id: 'not-mounted', name: '@test/not-mounted', active: false }
  ]);
  const fiber = await composition.mount({ name: '@test/available', plugin: { apply() {} } });
  expect(composition.snapshot()[0]?.active).toBe(true);
  await fiber.dispose();
  expect(composition.snapshot()[0]?.active).toBe(false);
  await composition.dispose();
});
