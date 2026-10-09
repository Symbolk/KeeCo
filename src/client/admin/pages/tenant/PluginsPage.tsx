import { Tabs } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useActiveTenantScope } from '@tlaic/shared/api';
import { useCan } from '@tlaic/shared/auth';
import { EnterpriseCatalogSurface, PluginCatalogSurface } from '@tlaic/shared/pluginMarket';
import { ProPageContainer } from '@tlaic/shared/ui';
import { PluginLifecycleSurface } from './PluginLifecycleSurface';
import { HarnessLifecyclePanel } from './HarnessLifecyclePanel';
import './PluginsPage.css';

export default function PluginsPage() {
  const navigate = useNavigate();
  const tenantId = useActiveTenantScope() ?? '';
  const canManage = useCan('tenant.manage');

  return (
    <ProPageContainer surface="admin" className="plugin-market-page">
      <Tabs
        defaultActiveKey="installed"
        items={[
          { key: 'installed', label: '已安装', children: <PluginLifecycleSurface tenantId={tenantId} /> },
          { key: 'catalog', label: '目录与来源', children: (
            <EnterpriseCatalogSurface
        tenantId={tenantId}
        canManage={canManage}
        onOpen={(document) =>
          navigate(
            `/market/plugin?${new URLSearchParams({
              id: document.product.packageKey,
              sourceId: document.product.sourceNamespace
            })}`
          )
        }
      />
          ) },
          { key: 'runtime', label: '运行状态', children: <HarnessLifecyclePanel tenantId={tenantId} /> },
          { key: 'contracts', label: '能力合同', children: <PluginCatalogSurface tenantId={tenantId} mode="governance" /> }
        ]}
      />
    </ProPageContainer>
  );
}
