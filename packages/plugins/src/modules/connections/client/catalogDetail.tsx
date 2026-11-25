import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { isRepositoryProvider } from '@keeco/shared/repositoryProviders';
import {
  PluginConnectionMessage,
  PluginConnectionSection
} from '@keeco/components/advanced/market/PluginAccountRow';
import { LocalPeerConnections } from './LocalPeerConnections';
import { bundledAccountProvider } from './catalogProviders';
import { PluginAccountSlot } from './PluginAccountSlot';
import { PluginServiceAccounts } from './PluginServiceAccounts';

export const connectionCatalogDetail: CatalogDetailProvider = ({
  pkg,
  enabledId,
  installed,
  manageAccounts,
  localOwner,
  hostAccountConnection
}) => {
  const key = pkg.hostKey ?? pkg.builtin;
  if (key === 'enterprise-link' || key === 'device-link') {
    const accounts =
      !installed || pkg.declaredConnections?.length ? undefined : !enabledId ? (
        <PluginConnectionSection title={copy(key === 'enterprise-link' ? '企业连接' : '其他设备')}>
          <PluginConnectionMessage>{copy('启用插件后可管理连接。')}</PluginConnectionMessage>
        </PluginConnectionSection>
      ) : key === 'enterprise-link' || !localOwner ? (
        hostAccountConnection
      ) : (
        <LocalPeerConnections />
      );
    return { accountLayout: true, accounts };
  }
  const provider = bundledAccountProvider(key ?? '');
  if (!provider || provider === 'feishu') return;
  const repository = isRepositoryProvider(provider);
  const settings = repository || provider === 'tencent-meeting';
  const showAccounts = (enabledId && settings) || (installed && !pkg.declaredConnections?.length);
  return {
    accountLayout: true,
    settingsStyle: settings,
    ...(repository && { accessTitle: copy('代码仓库访问权限') }),
    handlesDeclaredAccess: !!(settings && (enabledId || pkg.capabilityGroups?.length)),
    accounts:
      showAccounts &&
      (enabledId ? (
        <PluginAccountSlot>
          <PluginServiceAccounts
            provider={provider}
            embedded={!settings}
            summary={!manageAccounts}
            compact={manageAccounts && settings}
          />
        </PluginAccountSlot>
      ) : (
        <PluginConnectionSection title={copy('账号认证')}>
          <PluginConnectionMessage>{copy('启用插件后可连接账号。')}</PluginConnectionMessage>
        </PluginConnectionSection>
      ))
  };
};
