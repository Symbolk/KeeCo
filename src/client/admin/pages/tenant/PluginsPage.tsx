import { Tabs } from 'antd';
import { useActiveTenantScope } from '@tlaic/shared/api';
import { useCan } from '@tlaic/shared/auth';
import { EnterpriseCatalogSurface, PluginCatalogSurface } from '@tlaic/shared/pluginMarket';
import { ProPageContainer } from '@tlaic/shared/ui';
import { MarketThemeProvider } from '@tlaic/shared/ui/market/MarketThemeProvider';
import { PluginLifecycleSurface } from './PluginLifecycleSurface';
import { HarnessLifecyclePanel } from './HarnessLifecyclePanel';
import './PluginsPage.css';

export default function PluginsPage() {
  return (
    <MarketThemeProvider>
      <PluginsContent />
    </MarketThemeProvider>
  );
}

function PluginsContent() {
  const tenantId = useActiveTenantScope() ?? '';
  const canManage = useCan('tenant.manage');

  return (
    <ProPageContainer surface="admin" className="plugin-market-page">
      <Tabs
        defaultActiveKey="catalog"
        items={[
          {
            key: 'installed',
            label: '已安装',
            children: <PluginLifecycleSurface tenantId={tenantId} />
          },
          {
            key: 'catalog',
            label: '插件目录',
            children: (
              <EnterpriseCatalogSurface tenantId={tenantId} canManage={canManage} mode="browse" />
            )
          },
          {
            key: 'sources',
            label: '来源管理',
            children: (
              <EnterpriseCatalogSurface tenantId={tenantId} canManage={canManage} mode="sources" />
            )
          },
          {
            key: 'runtime',
            label: '运行状态',
            children: <HarnessLifecyclePanel tenantId={tenantId} />
          },
          {
            key: 'contracts',
            label: '能力合同',
            children: <PluginCatalogSurface tenantId={tenantId} mode="governance" />
          }
        ]}
      />
    </ProPageContainer>
  );
}
