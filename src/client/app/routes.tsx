import { SettingsCenter } from './settings/SettingsCenter';
import { ResourcesCenter } from './workspace/ResourcesCenter';
import { isSettingsManagedPath } from './settings/settingsNavigation';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import { ManagementCredentialBoundary } from '../shared/auth/ManagementCredentialBoundary';
import { lazy, useEffect } from 'react';
import {
  Navigate,
  Outlet,
  createBrowserRouter,
  useLocation,
  useParams,
  useSearchParams,
  type RouteObject
} from 'react-router-dom';
import { AuthProcessingPage, RequireAnyPermission } from '@keeco/shared/auth/core';
import { BrandingProvider } from '@keeco/shared/branding/provider';
import { RouteErrorBoundary } from '@keeco/components/basic/errors';
import { adminRouteChildren } from '../admin/routes';
import { useAgentCatalog } from '@keeco/shared/hooks';
import { readManagementSurfaceMode } from '../shared/menu/preferences';
import App from './App';
import { legacyManagementSurfaceHref } from './adminConsoleRedirect';
import { agentMentionNavigationState } from './agentLaunchNavigation';
import { useSignedIn } from './guestAccess';
import { collaborationPurposePath } from './pages/collaborationPurpose';
import { automationTemplateById } from './pages/automationTemplates';
import {
  marketAgentsPath,
  marketAgentEditorPath,
  marketModelsPath,
  marketPathForTab,
  marketplaceTabFromKey,
  marketPluginsPath,
  marketPluginDetailPath,
  marketSkillDetailPath,
  marketSkillsPath,
  marketWorkflowsPath,
  marketWorkflowEditorPath
} from './pages/marketRoutes';
import { managementWindowRoutes } from './workspace/managementWindowRoutes';
import { ManagementSurfaceBoundary, useManagementSurface } from '../shared/auth/productSurface';
import { uxReviewBasename } from './ux/reviewRouting';

const CompanionWidget = lazy(() => import('./companion/CompanionWidget'));
const AppLayout = lazy(() => import('./shells/AppLayout'));
const SessionLayout = lazy(() => import('./session/SessionLayout'));
const SessionPage = lazy(() => import('./session/SessionPage'));
const MeetingAgendaPage = lazy(() =>
  import('@keeco/plugins/builtin/meeting-agenda/client').then((module) => ({
    default: module.MeetingAgendaSurface
  }))
);
const PersonalCompanionEntry = lazy(() => import('./session/PersonalCompanionEntry'));
const LoginPage = lazy(() => import('./pages/login/LoginPage'));
const LoginTransitionPage = lazy(() => import('./pages/login/LoginTransitionPage'));
const LegacySessionRedirect = lazy(() => import('./session/LegacySessionRedirect'));
const DesktopWorkspace = lazy(() => import('./workspace/DesktopWorkspace'));
const DesktopHomePage = lazy(() => import('./desktop/DesktopHomePage'));
const AutomationPage = lazy(() => import('./pages/AutomationPage'));
const MarketPage = lazy(() => import('./pages/MarketPage'));
const MaasPage = lazy(() => import('./pages/MaasPage'));
const MarketWorkflowDetailPage = lazy(() => import('./pages/MarketWorkflowDetailPage'));
const MarketAgentDetailPage = lazy(() => import('./pages/MarketAgentDetailPage'));
const MarketSkillDetailPage = lazy(() => import('./pages/MarketSkillDetailPage'));
const MarketPluginDetailPage = lazy(() => import('./pages/MarketPluginDetailPage'));
const MarketAuthoringPage = lazy(() => import('./pages/MarketAuthoringPage'));
const AgentWorkspacePage = lazy(() => import('./pages/AgentWorkspacePage'));
const AssetConversionPage = lazy(() => import('./pages/AssetConversionPage'));
const MemoryPage = lazy(() => import('./pages/memory/MemoryPage'));
const HighlightsPage = lazy(() => import('./pages/highlights/HighlightsPage'));
const KnowledgeHubPage = lazy(() => import('./pages/knowledge/KnowledgeHubPage'));
const FilesPage = lazy(() => import('./pages/FilesPage'));
const MeetingRecordsPage = lazy(() => import('./pages/MeetingRecordsPage'));
const ConnectedDataPage = lazy(() => import('./pages/ConnectedDataPage'));
const CodingAgentPage = lazy(() => import('./pages/CodingAgentPage'));
const DeviceAuthorizationPage = lazy(() => import('./pages/DeviceAuthorizationPage'));
const EnterpriseConsentPage = lazy(() => import('./pages/EnterpriseConsentPage'));
const DesktopDownloadsPage = lazy(() => import('./pages/DesktopDownloadsPage'));
const AuthorizationsPage = lazy(() => import('./pages/AuthorizationsPage'));
const CompanionSettingsPage = lazy(() => import('./settings/CompanionSettings'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const MattersPage = lazy(() => import('./pages/MattersPage'));
const MatterPage = lazy(() => import('./pages/MatterHistoryPage'));
const AdminApp = lazy(() => import('../admin/App'));
const WelcomePage = lazy(() => import('./onboarding/WelcomePage'));

const applicationPageRoutes: RouteObject[] = [
  { path: '/download', element: <DesktopDownloadsPage /> },
  // The unified workspace is the home surface; /desktop remains an alias.
  { path: '/', element: <DesktopHomePage /> },
  { path: '/desktop', element: <DesktopHomePage /> },
  { path: '/agent', element: <LegacySessionRedirect /> },
  {
    path: '/session',
    element: <SessionLayout />,
    children: [
      { index: true, element: <SessionPage /> },
      { path: 'agenda', element: <MeetingAgendaPage /> },
      { path: 'companion', element: <PersonalCompanionEntry /> },
      { path: ':sessionId', element: <SessionPage /> }
    ]
  },
  { path: '/matters', element: <MattersPage /> },
  { path: '/matter', element: <MatterPage /> },
  { path: '/automations', element: <AutomationPage /> },
  { path: '/automations/new', element: <AutomationPage /> },
  { path: '/automations/edit', element: <AutomationPage /> },
  { path: '/automations/create/*', element: <LegacyAutomationConversationRedirect /> },
  { path: '/market', element: <Navigate to="/market/plugins" replace /> },
  { path: '/market/agents', element: <MarketPage /> },
  { path: '/market/agents/detail', element: <MarketAgentDetailPage /> },
  { path: '/market/workflows/detail', element: <MarketWorkflowDetailPage /> },
  { path: '/market/models/detail', element: <MaasPage view="detail" /> },
  { path: marketModelsPath, element: <MarketPage /> },
  { path: '/market/skills', element: <MarketPage /> },
  { path: '/market/genui', element: <Navigate to="/settings" replace /> },
  { path: marketWorkflowsPath, element: <MarketPage /> },
  { path: marketPluginsPath, element: <MarketPage /> },
  { path: marketPluginDetailPath, element: <MarketPluginDetailPage /> },
  { path: marketSkillDetailPath, element: <MarketSkillDetailPage /> },
  {
    path: marketAgentEditorPath,
    element: (
      <RequireAnyPermission perms={['agent.manage']}>
        <MarketAuthoringPage kind="studio" />
      </RequireAnyPermission>
    )
  },
  {
    path: marketWorkflowEditorPath,
    element: (
      <RequireAnyPermission perms={['workflow.author', 'agent.manage']}>
        <MarketAuthoringPage kind="workflow" />
      </RequireAnyPermission>
    )
  },
  { path: '/market/agents/launch', element: <LegacyAgentLaunchRedirect /> },
  { path: '/market/agents/launch/:agentId', element: <LegacyAgentLaunchRedirect /> },
  { path: '/aaas', element: <LegacyAgentCatalogRedirect /> },
  { path: '/aaas/launch', element: <LegacyAgentLaunchRedirect /> },
  { path: '/workspace', element: <AgentWorkspacePage /> },
  { path: '/maas', element: <Navigate to={marketModelsPath} replace /> },
  { path: '/maas/coding-agent', element: <CodingAgentPage /> },
  { path: '/plugins', element: <Navigate to={marketPluginsPath} replace /> },
  { path: '/skills', element: <Navigate to={marketSkillsPath} replace /> },
  { path: '/knowledge', element: <KnowledgeHubPage /> },
  { path: '/files', element: <ResourcesCenter><FilesPage /></ResourcesCenter> },
  { path: '/files/meetings', element: <ResourcesCenter><MeetingRecordsPage /></ResourcesCenter> },
  { path: '/files/sources', element: <ResourcesCenter><ConnectedDataPage /></ResourcesCenter> },
  { path: '/memory', element: <Navigate to="/memory/personal" replace /> },
  {
    path: '/memory/personal',
    element: <ResourcesCenter><MemoryPage /></ResourcesCenter>
  },
  {
    path: '/memory/team',
    element: <Navigate to="/memory/personal?section=team" replace />
  },
  { path: '/memory/agent', element: <Navigate to="/memory/personal?section=agent" replace /> },
  {
    path: '/memory/global',
    element: <Navigate to="/memory/personal?section=global" replace />
  },
  { path: '/highlights', element: <ResourcesCenter><HighlightsPage /></ResourcesCenter> },
  { path: '/asset-conversion', element: <AssetConversionPage /> },
  { path: '/asset-conversion/create', element: <AssetConversionPage /> },
  { path: '/notifications', element: <NotificationsPage /> },
  { path: '/authorizations', element: <AuthorizationsPage /> },
  { path: '/settings', element: <SettingsPage /> },
  { path: '/settings/companion', element: <CompanionSettingsPage /> }
];

export const applicationRoutes = applicationPageRoutes;

// Historical /?cid and /agent translate to the same neutral Session entry.
// Home is mounted by DesktopWorkspace, outside these routes.
// Retired launcher links return to the unified home and its direct navigation.
const legacyApplicationsRoute: RouteObject = {
  path: '/applications',
  element: <Navigate to="/" replace />
};
const windowRoutes: RouteObject[] = [
  legacyApplicationsRoute,
  {
    element: <AppLayout />,
    children: [
      ...applicationRoutes
        .filter((route) => !isSettingsManagedPath(route.path ?? ''))
        .map((route) =>
          route.path === '/' ? { ...route, element: <LegacySessionRedirect /> } : route
        ),
      {
        element: (
          <SettingsCenter>
            <Outlet />
          </SettingsCenter>
        ),
        children: [
          ...applicationRoutes.filter((route) => isSettingsManagedPath(route.path ?? '')),
          ...managementWindowRoutes.filter((route) => route.path === '/profile')
        ]
      }
    ]
  }
];

/**
 * 迁移期展示模式（设计方案 §8.3）：统一宿主模式下，平台管理 / 控制台 /
 * 个人设置始终在固定导航右侧由 DesktopWorkspace 挂载；
 * classic 模式仅保留管理站的整页外壳。切换偏好后由设置入口整页
 * 刷新，路由表在模块初始化时读取一次。
 */
export function buildRouterRoutes(managementHost: boolean, uxReview = false): RouteObject[] {
  managementHost = managementHost || uxReview;
  const settingsAndManagementRoutes = managementHost
    ? managementWindowRoutes
    : managementWindowRoutes.filter((route) => route.path === '/profile');
  return [
    {
      element: <App />,
      errorElement: <RouteErrorBoundary />,
      children: [
        { path: '/companion-widget', element: <CompanionWidget /> },
        { path: '/device/authorize', element: <DeviceAuthorizationPage /> },
        { path: '/enterprise/authorizations', element: <EnterpriseConsentPage /> },
        { path: '/welcome', element: <WelcomePage /> },
        { path: '/login', element: <LoginPage /> },
        { path: '/login/continue', element: <LoginTransitionPage /> },
        { path: '/auth/processing', element: <AuthProcessingPage /> },
        { path: '/auth/callback', element: <AuthProcessingPage /> },
        { path: '/auth/callback/:provider', element: <AuthProcessingPage /> },
        { path: '/admin/*', element: <LegacyManagementSurfaceRedirect /> },
        { path: '/platform/*', element: <LegacyManagementSurfaceRedirect /> },
        ...(managementHost
          ? []
          : [
              {
                handle: { surface: 'management' },
                element: (
                  <ManagementSurfaceBoundary>
                    <ManagementCredentialBoundary>
                      <BrandingProvider app="admin">
                        <AdminApp />
                      </BrandingProvider>
                    </ManagementCredentialBoundary>
                  </ManagementSurfaceBoundary>
                ),
                children: adminRouteChildren
              }
            ]),
        ...['memory', 'experiences', 'materials'].map((section) => ({
          path: `/profile/${section}`,
          element: <Navigate to="/memory/personal" replace />
        })),
        {
          path: '/profile/models',
          element: <Navigate to="/profile" replace />
        },
        {
          path: '/profile/channels',
          element: <Navigate to="/settings" replace />
        },
        {
          path: '/profile/security',
          element: <Navigate to="/settings?section=account" replace />
        },
        {
          path: '/profile/notifications',
          element: <Navigate to="/notifications" replace />
        },
        {
          handle: { surface: 'app' },
          element: (
            <DesktopWorkspace
              uxReview={uxReview}
              routes={[
                ...windowRoutes,
                ...settingsAndManagementRoutes.filter((route) => route.path !== '/profile')
              ]}
            />
          ),
          // 统一宿主模式下管理端路径也归 DesktopWorkspace 匹配：子路由仅参与
          // URL 匹配（DesktopWorkspace 不渲染 Outlet），右侧内容由 useRoutes
          // 按 routes prop 渲染，原有守卫与页面继续生效。
          children: [...applicationRoutes, legacyApplicationsRoute, ...settingsAndManagementRoutes]
        }
      ]
    }
  ];
}

const reviewBasename = uxReviewBasename(window.location.pathname, import.meta.env.DEV);
export const router = createBrowserRouter(
  buildRouterRoutes(readManagementSurfaceMode() === 'desktop', Boolean(reviewBasename)),
  { basename: reviewBasename }
);

function LegacyAutomationConversationRedirect() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { '*': routeSuffix } = useParams<'*'>();
  const [params] = useSearchParams();
  const [routeKind, routeValue] = routeSuffix?.split('/') ?? [];
  const cid =
    (routeKind === 'session' ? routeValue?.trim() : undefined) || params.get('cid')?.trim();
  const template = routeKind === 'template' ? automationTemplateById(routeValue) : undefined;
  return (
    <Navigate
      to={collaborationPurposePath('automation', cid)}
      replace
      state={template ? { initialPrompt: template.prompt } : undefined}
    />
  );
}

function LegacyAgentCatalogRedirect() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [params] = useSearchParams();
  return <Navigate to={marketPathForTab(marketplaceTabFromKey(params.get('tab')))} replace />;
}

function LegacyManagementSurfaceRedirect() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const managementEnabled = useManagementSurface();
  const location = useLocation();
  const destination = legacyManagementSurfaceHref(location);

  useEffect(() => {
    if (managementEnabled) window.location.replace(destination);
  }, [destination, managementEnabled]);

  return managementEnabled ? null : (
    <ContentState
      layout="fill"
      title={interfaceCopy('当前入口不可用。')}
      actions={<a href="/">{interfaceCopy('返回首页')}</a>}
    />
  );
}

function LegacyAgentLaunchRedirect() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [params] = useSearchParams();
  const { agentId: routeId } = useParams<'agentId'>();
  const agentId = params.get('id')?.trim() || routeId?.trim() || '';
  const signedIn = useSignedIn();
  const agents = useAgentCatalog(undefined, { enabled: signedIn && Boolean(agentId) });
  if (!agentId) return <Navigate to={marketAgentsPath} replace />;
  if (!signedIn) return <Navigate to="/" replace />;
  if (agents.isLoading) return null;
  const agent = agents.data?.find((item) => item.id === agentId || item.tenantAgentId === agentId);
  if (!agent) return <Navigate to={marketAgentsPath} replace />;
  return (
    <Navigate
      to="/session"
      replace
      state={agentMentionNavigationState({
        id: agent.id,
        name: agent.name,
        subtitle: agent.subtitle,
        avatarUrl: agent.avatarUrl
      })}
    />
  );
}
