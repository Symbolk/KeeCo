import { expect, it } from 'vitest';
import { isUserFacingPlugin, pluginServiceProvider, isLingjiPlugin } from './pluginCapabilities';
import type { PluginDisplayDocument } from './display';
function doc(sourceNamespace: string, packageKey: string) {
  return { product: { sourceNamespace, packageKey } } as PluginDisplayDocument;
}
it('separates runtime infrastructure from discoverable capabilities without hiding third-party packages', () => {
  expect(isUserFacingPlugin(doc('bundled', 'personal-local-storage'))).toBe(false);
  expect(isUserFacingPlugin(doc('bundled', 'harness.loader'))).toBe(false);
  expect(isUserFacingPlugin(doc('bundled', 'connector-feishu'))).toBe(true);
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
