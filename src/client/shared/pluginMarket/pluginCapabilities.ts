import type { PluginDisplayDocument } from './display';
import type { ServiceProvider } from '../connections/ConnectServiceForm';
export type PluginAccountProvider = ServiceProvider | 'feishu' | 'tencent-meeting';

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
  'feishu-channel',
  'wecom-channel',
  'wechat-channel',
  'dingtalk-channel',
  'telegram-channel',
  'connector-feishu',
  'connector-tencent-meeting',
  'connector-github',
  'connector-gitee',
  'connector-http-request'
]);

export function isUserFacingPlugin(document: PluginDisplayDocument): boolean {
  return (
    document.product.sourceNamespace !== 'bundled' ||
    bundledProducts.has(document.product.packageKey)
  );
}

/** Exact first-party identities prevent imported packages impersonating account managers. */
export function pluginServiceProvider(
  document: PluginDisplayDocument
): PluginAccountProvider | undefined {
  if (document.product.sourceNamespace !== 'bundled') return undefined;
  const providers: Record<string, PluginAccountProvider> = {
    'connector-feishu': 'feishu',
    'connector-tencent-meeting': 'tencent-meeting',
    'connector-github': 'github',
    'connector-gitee': 'gitee',
    'connector-http-request': 'http-request'
  };
  return providers[document.product.packageKey];
}

/** Curated first-party section; names and imported metadata never establish membership. */
export function isLingjiPlugin(document: Pick<PluginDisplayDocument, 'product'>): boolean {
  return (
    document.product.sourceNamespace === 'keeco-data' &&
    document.product.packageKey === 'keeco-data'
  );
}
