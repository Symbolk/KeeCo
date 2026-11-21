import type { AgentPluginView } from '@keeco/shared/api/types/agentLifecycle';

function sourceLabel(plugin: AgentPluginView) {
  const scope =
    plugin.installationScope === 'user'
      ? '个人'
      : plugin.installationScope === 'tenant'
        ? '共享'
        : plugin.installationScope === 'workspace'
          ? '项目'
          : plugin.packageKey;
  return `${scope} · ${plugin.packageVersion}`;
}

/** Show an installation reference only when scope and version cannot distinguish choices. */
export function pluginInstallationLabel(
  plugin: AgentPluginView,
  catalog: readonly AgentPluginView[]
) {
  const label = sourceLabel(plugin);
  return catalog.some(
    (item) =>
      item.pluginKey === plugin.pluginKey &&
      item.installationHandle !== plugin.installationHandle &&
      sourceLabel(item) === label
  )
    ? `${label} · ${plugin.installationHandle}`
    : label;
}
