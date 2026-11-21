import { expect, it } from 'vitest';
import { bundledAccountProvider } from '@keeco/plugins/connections/client/catalogProviders';
import { isLingjiDataPlugin } from './pluginProductTags';

it('binds canonical and historical host identities to the same account editor', () => {
  expect(bundledAccountProvider('feishu')).toBe('feishu');
  for (const id of ['github', 'gitee', 'http-request', 'tencent-meeting']) {
    expect(bundledAccountProvider(id)).toBe(id);
    expect(bundledAccountProvider('connector-' + id)).toBe(id);
  }
  for (const id of ['connector-feishu', 'GitHub', 'toString', '']) {
    expect(bundledAccountProvider(id)).toBeUndefined();
  }
});

it('recognizes the registered Lingji data product by namespace and package key', () => {
  const registered = { sourceNamespace: 'keeco-data', packageKey: 'keeco-data' };
  expect(isLingjiDataPlugin({ product: registered })).toBe(true);
  expect(isLingjiDataPlugin({ product: { ...registered, sourceNamespace: 'community' } })).toBe(
    false
  );
  expect(isLingjiDataPlugin({ product: { ...registered, packageKey: 'other' } })).toBe(false);
});
