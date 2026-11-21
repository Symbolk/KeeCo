import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { FeishuPluginPermissions } from './FeishuPluginPermissions';

export { FeishuPluginPermissions };
export const feishuCatalogDetail: CatalogDetailProvider = ({ pkg, enabledId }) => {
  if ((pkg.hostKey ?? pkg.builtin) !== 'feishu') return;
  return {
    accountLayout: true,
    accounts: <FeishuPluginPermissions pkg={pkg} installationId={enabledId} />,
    handlesDeclaredAccess: true,
    capabilitiesInDetails: true,
    description: copy('连接你的飞书账号，按需授权日历、文档等功能。')
  };
};
