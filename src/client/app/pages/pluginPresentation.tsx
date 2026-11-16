import type { CatalogItemData } from '@keeco/components/advanced';
import type { ExecutionPluginCatalogItemView } from '@keeco/shared/api';
import { authoringIdentity } from '@keeco/shared/assets/logos/capabilities/authoring';
import {
  PluginAvatar,
  PluginIdentity,
  PluginStatus,
  pluginCategoryName
} from '@keeco/components/advanced/PluginVisual';
import { PluginContractTag } from '../plugins/catalog';
import {
  pluginAvailabilityLabel,
  pluginConfigurationLabel,
  pluginConfigurationNeedsAttention
} from './pluginConfigurationPresentation';

export function pluginCategoryLabel(plugin: ExecutionPluginCatalogItemView) {
  return pluginCategoryName(plugin.category, plugin.contract);
}

export function pluginClassificationLabel(plugin: ExecutionPluginCatalogItemView) {
  const contract = plugin.contract.trim();
  const category = pluginCategoryLabel(plugin);
  return contract ? `${category} · ${contract}` : category;
}

export function PluginGlyph({
  plugin,
  size = 19
}: {
  plugin: ExecutionPluginCatalogItemView;
  size?: number;
}) {
  const identity = authoringIdentity(plugin.cordisDocument?.product);
  return identity ? (
    <img src={identity.mark} alt="" width={size} height={size} />
  ) : (
    <PluginAvatar plugin={plugin} size={size} className="plugin-icon" />
  );
}

/** One catalog projection for the market selector and every collaboration plugin list. */
export function executionPluginCatalogItemData(
  plugin: ExecutionPluginCatalogItemView,
  state?: string
): CatalogItemData {
  const configuration = pluginConfigurationLabel(plugin);
  const availability = pluginAvailabilityLabel(plugin);
  const needsAttention = pluginConfigurationNeedsAttention(plugin);
  const platformManaged =
    plugin.availability === 'ready' &&
    !plugin.selectable &&
    plugin.statusDetail === 'plugin_managed_by_platform';
  const status =
    (needsAttention ? configuration : null) ||
    availability ||
    state ||
    (plugin.availability === 'ready' ? '可用' : '暂不可用');
  return {
    title: plugin.name,
    identifier: plugin.packageKey || plugin.id,
    description: plugin.summary || '',
    icon: <PluginGlyph plugin={plugin} size={22} />,
    source: plugin.providerName || '会话能力',
    status,
    tags: [
      pluginCategoryLabel(plugin),
      ...(state && state !== status ? [state] : []),
      ...(configuration && !needsAttention && configuration !== status ? [configuration] : []),
      ...(platformManaged ? ['平台管理'] : [])
    ]
  };
}

export function ExecutionPluginFacts({
  plugin,
  state
}: {
  plugin: ExecutionPluginCatalogItemView;
  state?: string;
}) {
  const configuration = pluginConfigurationLabel(plugin);
  const availability = pluginAvailabilityLabel(plugin);
  const needsAttention = pluginConfigurationNeedsAttention(plugin);
  const platformManaged =
    plugin.availability === 'ready' &&
    !plugin.selectable &&
    plugin.statusDetail === 'plugin_managed_by_platform';
  return (
    <div className="plugin-identity__badges">
      <PluginContractTag contract={plugin.contract} />
      {state && state !== '已添加' ? <PluginStatus tone="selected">{state}</PluginStatus> : null}
      {configuration && needsAttention ? (
        <PluginStatus tone="warning">{configuration}</PluginStatus>
      ) : null}
      {availability ? <PluginStatus tone="warning">{availability}</PluginStatus> : null}
      {platformManaged ? <PluginStatus tone="success">平台管理</PluginStatus> : null}
      {configuration && !needsAttention ? (
        <span className="plugin-identity__category">{configuration}</span>
      ) : null}
    </div>
  );
}

export function ExecutionPluginIdentity({
  plugin,
  state
}: {
  plugin: ExecutionPluginCatalogItemView;
  state?: string;
}) {
  const configuration = pluginConfigurationLabel(plugin);
  const availability = pluginAvailabilityLabel(plugin);
  const needsAttention = pluginConfigurationNeedsAttention(plugin);
  const platformManaged =
    plugin.availability === 'ready' &&
    !plugin.selectable &&
    plugin.statusDetail === 'plugin_managed_by_platform';
  return (
    <PluginIdentity
      plugin={plugin}
      summary={plugin.summary}
      badges={
        <>
          <PluginContractTag contract={plugin.contract} />
          {state && state !== '已添加' ? (
            <PluginStatus tone="selected">{state}</PluginStatus>
          ) : null}
          {configuration && needsAttention ? (
            <PluginStatus tone="warning">{configuration}</PluginStatus>
          ) : null}
          {availability ? <PluginStatus tone="warning">{availability}</PluginStatus> : null}
          {platformManaged ? <PluginStatus tone="success">平台管理</PluginStatus> : null}
          {configuration && !needsAttention ? (
            <span className="plugin-identity__category">{configuration}</span>
          ) : null}
        </>
      }
    />
  );
}
