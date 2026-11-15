import { expect, it } from 'vitest';
import type { PluginDisplayDocument } from './display';
import { isLingjiPlugin, isUserFacingPlugin, pluginServiceProvider } from './pluginCapabilities';
function doc(sourceNamespace: string, packageKey: string) {
  return { product: { sourceNamespace, packageKey } } as PluginDisplayDocument;
}
it('separates runtime infrastructure from discoverable capabilities without hiding third-party packages', () => {
  expect(isUserFacingPlugin(doc('bundled', 'personal-local-storage'))).toBe(false);
  expect(isUserFacingPlugin(doc('bundled', 'harness.loader'))).toBe(false);
  expect(isUserFacingPlugin(doc('bundled', 'feishu'))).toBe(true);
  for (const old of ['connector-feishu', 'feishu-channel', 'connectors-feishu'])
    expect(isUserFacingPlugin(doc('bundled', old))).toBe(false);
  expect(pluginServiceProvider(doc('bundled', 'feishu'))).toBe('feishu');
  expect(pluginServiceProvider(doc('community', 'feishu'))).toBeUndefined();
  expect(isUserFacingPlugin(doc('bundled', 'meeting'))).toBe(true);
  expect(isUserFacingPlugin(doc('community', 'personal-local-storage'))).toBe(true);
});
it('binds account management only to exact first-party plugin identities', () => {
  expect(pluginServiceProvider(doc('bundled', 'connector-github'))).toBe('github');
  expect(pluginServiceProvider(doc('bundled', 'connector-tencent-meeting'))).toBe(
    'tencent-meeting'
  );
  expect(pluginServiceProvider(doc('community', 'connector-github'))).toBeUndefined();
});

it('curates Lingji by exact registered identity, not a copied name or package key', () => {
  expect(isLingjiPlugin(doc('keeco-data', 'keeco-data'))).toBe(true);
  expect(isLingjiPlugin(doc('community', 'keeco-data'))).toBe(false);
  expect(isLingjiPlugin(doc('keeco-data', 'other'))).toBe(false);
});
