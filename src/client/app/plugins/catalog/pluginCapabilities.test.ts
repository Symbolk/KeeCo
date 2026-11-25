import { expect, it } from 'vitest';
import { isLingjiDataPlugin } from './pluginProductTags';

it('recognizes the registered Lingji data product by namespace and package key', () => {
  const registered = { sourceNamespace: 'keeco-data', packageKey: 'keeco-data' };
  expect(isLingjiDataPlugin({ product: registered })).toBe(true);
  expect(isLingjiDataPlugin({ product: { ...registered, sourceNamespace: 'community' } })).toBe(
    false
  );
  expect(isLingjiDataPlugin({ product: { ...registered, packageKey: 'other' } })).toBe(false);
});
