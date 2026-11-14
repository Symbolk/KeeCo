import type { PluginAccountProvider } from '@keeco/plugins/builtin/connections/client/PluginServiceAccounts';
import type { PluginDisplayDocument } from './display';
import { lingjiHostProduct } from './pluginProductTags';
export { isLingjiDataPlugin as isLingjiPlugin } from './pluginProductTags';

/** Product discovery only. Runtime inventory and execution authority remain unchanged. */
const bundledProducts = new Set([
  'meeting',
  'coding',
  'office',
  'whiteboard',
  'knowledge',
  'directory',
  'browser',
  'computer',
  'speech',
  'meeting-agenda',
  'memory',
  'automation',
  'websearch',
  'conversion',
  'evaluation',
  'bench-skillsbench',
  'sandbox',
  'agent-creator',
  'skill-creator',
  'agent-optimizer',
  'skill-optimizer',
  'wecom-channel',
  'wechat-channel',
  'dingtalk-channel',
  'telegram-channel',
  'feishu',
  'connector-tencent-meeting',
  'connector-github',
  'connector-gitee',
  'connector-http-request'
]);

export function isUserFacingPlugin(document: PluginDisplayDocument): boolean {
  return (
    document.product.sourceNamespace !== 'bundled' ||
    bundledProducts.has(document.product.packageKey) ||
    !!lingjiHostProduct(document.product.packageKey)
  );
}

const bundledAccountProviders: Record<string, PluginAccountProvider> = {
  feishu: 'feishu',
  'github': 'github',
  'gitee': 'gitee',
  'http-request': 'http-request',
  'tencent-meeting': 'tencent-meeting',
  'connector-tencent-meeting': 'tencent-meeting',
  'connector-github': 'github',
  'connector-gitee': 'gitee',
  'connector-http-request': 'http-request'
};

/** First-party package keys that can fill the shared account slot. */
export function bundledAccountProvider(packageKey: string): PluginAccountProvider | undefined {
  return bundledAccountProviders[packageKey];
}

/** Exact first-party identities prevent imported packages impersonating account managers. */
export function pluginServiceProvider(
  document: PluginDisplayDocument
): PluginAccountProvider | undefined {
  if (document.product.sourceNamespace !== 'bundled') return undefined;
  return bundledAccountProvider(document.product.packageKey);
}
