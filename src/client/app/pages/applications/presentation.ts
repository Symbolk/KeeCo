import type { AppDefinition, AppInstallation } from '@keeco/contracts';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export const applicationKinds = {
  builtin: '内置应用',
  os: '系统应用',
  external: '外部应用',
  standalone: '独立应用'
};
export const hostNames = { desktop: '桌面', web: 'Web', mobile: '手机与平板' };

/** Show only explicitly declared protocol adapters; provider names are not protocol evidence. */
export function agentProtocols(definition: AppDefinition): string[] {
  const adapters = definition.components.flatMap((component) => {
    if (component.driver !== 'agent-adapter') return [];
    const connection = definition.requirements.connections.find(
      (item) => item.key === component.connection
    );
    return [component.adapter, connection?.adapter];
  });
  return [...new Set(adapters.filter((adapter) => adapter === 'acp' || adapter === 'a2a'))].map(
    (adapter) => adapter!.toUpperCase()
  );
}
export function installationLabel(row: AppInstallation) {
  if (row.desiredState === 'disabled') return copy('已停用');
  if (row.desiredState === 'uninstalled') return copy('已卸载');
  if (row.desiredState === 'uninstalling') return copy('卸载中');
  if (row.failure?.code === 'connection-required') return copy('待连接');
  if (row.failure?.code === 'authorization-required') return copy('待授权');
  return copy(
    {
      pending: '准备中',
      ready: '已安装',
      failed: '需要处理',
      disabled: '已停用',
      uninstalling: '卸载中',
      uninstalled: '已卸载'
    }[row.observedState]
  );
}
export function applicationError(error: unknown) {
  const code = error instanceof ApiError ? apiProblemCode(error) : undefined;
  const messages: Record<string, string> = {
    app_conflict: '应用状态已变化，请刷新后重试。',
    app_forbidden: '当前操作未获授权，请检查应用权限或联系发布者。',
    app_not_found: '应用或版本已不可用，请返回应用列表刷新。',
    app_revoked: '此版本已撤销，请选择发布者提供的可用版本。',
    app_invalid: '提交内容不符合应用规范，请检查后重试。',
    app_unavailable: '当前宿主无法完成此操作，请检查连接和应用状态后重试。',
    app_manifest_invalid: 'app.yaml 中有无效的字段或引用，请按错误位置修改。',
    app_manifest_invalid_yaml: 'app.yaml 格式有误，请修改后重新提交。',
    app_manifest_unsupported_version: '此 app.yaml 规范版本尚不支持。',
    app_package_invalid: '应用包不符合规范，请检查文件及入口路径。'
  };
  return copy(
    (code && messages[code]) ||
      (error instanceof ApiError && error.status === 0
        ? '网络连接中断，请检查网络后重试。'
        : '操作未完成，请刷新后重试。')
  );
}
export function applicationHref(
  params: URLSearchParams,
  values: Record<string, string | null>,
  pathname = '/market'
) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return `${pathname}${next.size ? `?${next}` : ''}`;
}
