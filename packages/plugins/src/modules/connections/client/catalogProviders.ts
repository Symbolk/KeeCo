import type { PluginAccountProvider } from '@keeco/plugins/connections/client/PluginServiceAccounts';

const bundledAccountProviders: Record<string, PluginAccountProvider> = {
  feishu: 'feishu',
  github: 'github',
  gitee: 'gitee',
  'http-request': 'http-request',
  'tencent-meeting': 'tencent-meeting',
  'connector-tencent-meeting': 'tencent-meeting',
  'connector-github': 'github',
  'connector-gitee': 'gitee',
  'connector-http-request': 'http-request'
};

/** First-party package keys that can fill the shared account slot. */
export function bundledAccountProvider(packageKey: string): PluginAccountProvider | undefined {
  return Object.hasOwn(bundledAccountProviders, packageKey)
    ? bundledAccountProviders[packageKey]
    : undefined;
}

const permissionLabels = new Map([
  ['connector.http-request.get', '读取已授权的 HTTP 服务'],
  ['connector.http-request.post', '向已授权的 HTTP 服务发送请求']
]);
export const connectionPermissionLabel = (permission: string) => permissionLabels.get(permission);
