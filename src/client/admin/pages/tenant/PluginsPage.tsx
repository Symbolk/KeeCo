import { useSearchParams } from 'react-router-dom';
import { Tabs } from '@keeco/components/basic';
import { useActiveTenantScope } from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import { EnterpriseCatalogSurface, PluginCatalogSurface } from '@keeco/shared/pluginMarket';
import { ProPageContainer } from '@keeco/components/advanced';
import { MarketThemeProvider } from '@keeco/components/advanced/market/MarketThemeProvider';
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
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get('pluginTab') ?? 'catalog';
  const activeTab = ['installed', 'catalog', 'sources', 'runtime', 'contracts'].includes(requestedTab)
    ? requestedTab : 'catalog';

  return (
    <ProPageContainer surface="admin" className="plugin-market-page">
      <Tabs
        activeKey={activeTab}
        onChange={(tab) => {
          const next = new URLSearchParams(params);
          if (tab === 'catalog') next.delete('pluginTab');
          else next.set('pluginTab', tab);
          setParams(next, { replace: true });
        }}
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
