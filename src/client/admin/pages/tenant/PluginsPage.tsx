import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useActiveTenantScope } from '@tlaic/shared/api';
import { useCan } from '@tlaic/shared/auth';
import { EnterpriseCatalogSurface, PluginCatalogSurface } from '@tlaic/shared/pluginMarket';
import { AdminPageHeader } from '../../components/AdminPageHeader';
import { PluginLifecycleSurface } from './PluginLifecycleSurface';
import { HarnessLifecyclePanel } from './HarnessLifecyclePanel';
import './PluginsPage.css';

export default function PluginsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tenantId = useActiveTenantScope() ?? '';
  const canManage = useCan('tenant.manage');

  return (
    <main className="plugin-market-page admin-ui-page">
      <AdminPageHeader
        kicker={t('pluginMarket.page.kicker', {
          defaultValue: '智能体与应用 / 插件治理'
        })}
        title={t('pluginMarket.page.title', { defaultValue: '插件治理' })}
        description={t('pluginMarket.page.description', {
          defaultValue: '查看租户成员可发现的插件、当前可用性，以及插件参与运行的时机。'
        })}
      />
      <PluginLifecycleSurface tenantId={tenantId} />
      <HarnessLifecyclePanel tenantId={tenantId} />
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
      <PluginCatalogSurface tenantId={tenantId} mode="governance" />
    </main>
  );
}
