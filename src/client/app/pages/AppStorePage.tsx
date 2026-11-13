import { Navigate, useLocation, useSearchParams, useNavigate } from 'react-router-dom';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { useAuth } from '@keeco/shared/auth';
import { Button, ContentState } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ApplicationStore } from './applications/ApplicationStore';
import { CapabilitiesWorkspace } from '../workspace/CapabilitiesWorkspace';
import { capabilityMarketPath, capabilitySettingsHref } from './applications/capabilityNavigation';
import { capabilitySection } from '../workspace/capabilitySections';
import { ProtocolSupportPage } from './applications/ProtocolSupportPage';

/** All application discovery and management consumes the canonical app.yaml catalog. */
export default function AppStorePage() {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const location = useLocation(),
    [params] = useSearchParams(),
    navigate = useNavigate();
  const owner =
    user?.kind === 'local-owner'
      ? user.ownerId && `local-owner:${user.ownerId}`
      : user?.accountId && `account:${user.accountId}`;
  if (status !== 'authenticated' || !owner)
    return <ContentState title={interfaceCopy('正在确认身份')} busy />;
  const management = location.pathname.startsWith('/settings/capabilities/');
  if (management) return <ApplicationStore key={owner} owner={owner} management />;
  if (
    ['installation', 'connections', 'permissions'].includes(params.get('tab') ?? '') &&
    (params.has('app') || params.has('installation'))
  ) {
    const selection = params.get('installation')
      ? { installation: params.get('installation')! }
      : { app: params.get('app')! };
    return (
      <Navigate
        replace
        to={capabilitySettingsHref(
          capabilitySection(capabilityMarketPath(location.pathname)).key,
          { ...selection, tab: params.get('tab')! },
          location.pathname + location.search
        )}
      />
    );
  }
  if (location.pathname === '/market/components') {
    const destination =
      params.has('app') || params.has('installation') ? 'applications' : 'protocols';
    return <Navigate to={`/market/${destination}${location.search}`} replace />;
  }
  if (location.pathname === '/market/protocols')
    return (
      <CapabilitiesWorkspace>
        <ProtocolSupportPage />
      </CapabilitiesWorkspace>
    );
  if (location.pathname === '/market/templates' || params.get('section') === 'templates')
    return (
      <CapabilitiesWorkspace>
        <ProPageContainer
          className="application-store"
          scrollable
          title={interfaceCopy(params.get('panel') === 'brands' ? '品牌' : '模板')}
        >
          {!params.get('id') && (
            <Button onClick={() => navigate('/market')}>{interfaceCopy('返回应用商店')}</Button>
          )}
          <PluginSurface slot="market.section" id="templates" />
        </ProPageContainer>
      </CapabilitiesWorkspace>
    );
  return (
    <CapabilitiesWorkspace>
      <ApplicationStore key={owner} owner={owner} />
    </CapabilitiesWorkspace>
  );
}
