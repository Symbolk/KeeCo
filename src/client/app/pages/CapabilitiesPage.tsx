import { linKeeMemConnection } from '@keeco/plugins/builtin/memory/public';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { useAuth } from '@keeco/shared/auth';
import { Button, ContentState } from '@keeco/components/basic';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { CapabilitiesWorkspace } from '../workspace/CapabilitiesWorkspace';
import { capabilitySection } from '../workspace/capabilitySections';
import { capabilityMarketPath, legacyCapabilityHref } from './capabilities/capabilityNavigation';
import { ProtocolSupportPage } from './capabilities/ProtocolSupportPage';
import { PluginLibraryPage } from './PluginLibraryPage';

export default function CapabilitiesPage() {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const location = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const owner = user?.kind === 'local-owner' ? user.ownerId : user?.accountId;
  if (status !== 'authenticated' || !owner)
    return <ContentState title={copy('正在确认身份')} busy />;

  if (location.pathname.startsWith('/settings/capabilities/'))
    return (
      <Navigate
        to={legacyCapabilityHref(location.pathname, location.search) + location.hash}
        replace
        state={location.state}
      />
    );
  const management =
    params.get('panel') === 'config' && (params.has('plugin') || params.has('external'));
  if (
    location.pathname === '/market/plugins' &&
    params.get('section') === linKeeMemConnection.serverName
  )
    return (
      <CapabilitiesWorkspace>
        <PluginSurface slot="market.section" id="linkeemem.libraries" />
      </CapabilitiesWorkspace>
    );
  if (location.pathname === '/market/templates' || params.get('section') === 'templates') {
    const back = location.state?.officePluginReturn;
    const fromPlugin = typeof back === 'string' && /^\/market\/plugins(?:\?|$)/.test(back);
    return (
      <CapabilitiesWorkspace>
        <ProPageContainer
          className="application-store"
          scrollable
          title={
            params.get('id') ? false : copy(params.get('panel') === 'brands' ? '品牌' : '模板')
          }
        >
          {!params.get('id') && (
            <Button onClick={() => navigate(fromPlugin ? back : '/market/plugins')}>
              {copy(fromPlugin ? '返回插件详情' : '返回插件目录')}
            </Button>
          )}
          <PluginSurface slot="market.section" id="templates" />
        </ProPageContainer>
      </CapabilitiesWorkspace>
    );
  }
  if (location.pathname === '/market/components')
    return <Navigate to="/market/protocols" replace />;
  const category = capabilitySection(capabilityMarketPath(location.pathname))?.key;
  if (!category) return <Navigate to="/market/plugins" replace state={location.state} />;
  const page =
    category === 'protocols' ? (
      <ProtocolSupportPage />
    ) : (
      <PluginLibraryPage
        key={JSON.stringify([owner, user?.tenantId, category])}
        category={category}
        management={management}
      />
    );
  return <CapabilitiesWorkspace>{page}</CapabilitiesWorkspace>;
}
