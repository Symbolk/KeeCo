import { lazy, useEffect } from 'react';
import {
  Navigate,
  createBrowserRouter,
  useLocation,
  useParams,
  useSearchParams
} from 'react-router-dom';
import { AuthProcessingPage, RequireAnyPermission } from '@tlaic/shared/auth/core';
import { BrandingProvider } from '@tlaic/shared/branding/provider';
import { RouteErrorBoundary } from '@tlaic/shared/ui/errors';
import { adminRouteChildren } from '../admin/routes';
import App from './App';
import { legacyManagementSurfaceHref } from './adminConsoleRedirect';
import { agentLaunchPath } from './agentLaunchNavigation';
import { collaborationPurposePath } from './pages/collaborationPurpose';
import { automationTemplateById } from './pages/automationTemplates';
import {
  marketAgentsPath,
  marketAgentEditorPath,
  marketModelsPath,
  marketPathForTab,
  marketPluginsPath,
  marketPluginDetailPath,
  marketSkillDetailPath,
  marketSkillsPath,
  marketWorkflowsPath,
  marketWorkflowEditorPath,
  marketplaceTabFromKey
} from './pages/marketRoutes';

const AppLayout = lazy(() => import('./shells/AppLayout'));
const ProfileLayout = lazy(() => import('./shells/ProfileLayout'));
const LoginPage = lazy(() => import('./pages/login/LoginPage'));
const LoginTransitionPage = lazy(() => import('./pages/login/LoginTransitionPage'));
const CollaborationAgentPage = lazy(() => import('./pages/CollaborationAgentPage'));
const AutomationPage = lazy(() => import('./pages/AutomationPage'));
const MarketPage = lazy(() => import('./pages/MarketPage'));
const MarketSkillDetailPage = lazy(() => import('./pages/MarketSkillDetailPage'));
const MarketPluginDetailPage = lazy(() => import('./pages/MarketPluginDetailPage'));
const MarketAuthoringPage = lazy(() => import('./pages/MarketAuthoringPage'));
const AgentLaunchPage = lazy(() => import('./pages/AgentLaunchPage'));
const AgentWorkspacePage = lazy(() => import('./pages/AgentWorkspacePage'));
const AssetConversionPage = lazy(() => import('./pages/AssetConversionPage'));
const MemoryWorkbenchPage = lazy(() => import('./pages/memory/MemoryWorkbenchPage'));
const KnowledgeHubPage = lazy(() => import('./pages/knowledge/KnowledgeHubPage'));
const CodingAgentPage = lazy(() => import('./pages/CodingAgentPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const MattersPage = lazy(() => import('./pages/MattersPage'));
const MatterPage = lazy(() => import('./pages/MatterPage'));
const AdminApp = lazy(() => import('../admin/App'));

export const router = createBrowserRouter([
  {
    element: <App />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/login/continue', element: <LoginTransitionPage /> },
      { path: '/auth/processing', element: <AuthProcessingPage /> },
      { path: '/auth/callback', element: <AuthProcessingPage /> },
      { path: '/auth/callback/:provider', element: <AuthProcessingPage /> },
      { path: '/admin/*', element: <LegacyManagementSurfaceRedirect /> },
      { path: '/platform/*', element: <LegacyManagementSurfaceRedirect /> },
      {
        handle: { surface: 'management' },
        element: (
          <BrandingProvider app="admin">
            <AdminApp />
          </BrandingProvider>
        ),
        children: adminRouteChildren
      },
      {
        handle: { surface: 'profile' },
        element: <ProfileLayout />,
        children: [
          { path: '/profile', element: <ProfilePage /> },
          { path: '/profile/token', element: <ProfilePage /> },
          { path: '/profile/billing', element: <ProfilePage /> },
          { path: '/profile/model-access', element: <ProfilePage /> },
          { path: '/profile/api-keys', element: <ProfilePage /> }
        ]
      },
      {
        path: '/profile/models',
        element: <Navigate to="/profile" replace />
      },
      {
        path: '/profile/channels',
        element: <Navigate to="/settings?section=channels" replace />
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
        element: <AppLayout />,
        children: [
          { path: '/', element: <CollaborationAgentPage /> },
          { path: '/agent', element: <CollaborationAgentPage /> },
          { path: '/matters', element: <MattersPage /> },
          { path: '/matter', element: <MatterPage /> },
          { path: '/automations', element: <AutomationPage /> },
          { path: '/automations/new', element: <AutomationPage /> },
          { path: '/automations/edit', element: <AutomationPage /> },
          { path: '/automations/create/*', element: <LegacyAutomationConversationRedirect /> },
          { path: '/market', element: <Navigate to={marketAgentsPath} replace /> },
          { path: '/market/agents', element: <MarketPage /> },
          { path: marketModelsPath, element: <MarketPage /> },
          { path: '/market/skills', element: <MarketPage /> },
          { path: marketWorkflowsPath, element: <MarketPage /> },
          { path: '/market/plugins', element: <MarketPage /> },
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
          { path: '/market/agents/launch', element: <AgentLaunchPage /> },
          { path: '/aaas', element: <LegacyAaasRedirect /> },
          { path: '/aaas/launch', element: <LegacyAaasLaunchRedirect /> },
          { path: '/workspace', element: <AgentWorkspacePage /> },
          { path: '/maas', element: <Navigate to={marketModelsPath} replace /> },
          { path: '/maas/coding-agent', element: <CodingAgentPage /> },
          { path: '/plugins', element: <Navigate to={marketPluginsPath} replace /> },
          { path: '/skills', element: <Navigate to={marketSkillsPath} replace /> },
          { path: '/knowledge', element: <KnowledgeHubPage /> },
          { path: '/memory', element: <Navigate to="/memory/personal" replace /> },
          {
            path: '/memory/personal',
            element: <MemoryWorkbenchPage />
          },
          {
            path: '/memory/team',
            element: <Navigate to="/memory/personal" replace />
          },
          {
            path: '/memory/global',
            element: <Navigate to="/memory/personal" replace />
          },
          { path: '/asset-conversion', element: <AssetConversionPage /> },
          { path: '/asset-conversion/create', element: <AssetConversionPage /> },
          { path: '/notifications', element: <NotificationsPage /> },
          { path: '/settings', element: <SettingsPage /> }
        ]
      }
    ]
  }
]);

function LegacyAutomationConversationRedirect() {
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

function LegacyAaasRedirect() {
  const [params] = useSearchParams();
  return <Navigate to={marketPathForTab(marketplaceTabFromKey(params.get('tab')))} replace />;
}

function LegacyManagementSurfaceRedirect() {
  const location = useLocation();
  const destination = legacyManagementSurfaceHref(location);

  useEffect(() => {
    window.location.replace(destination);
  }, [destination]);

  return null;
}

function LegacyAaasLaunchRedirect() {
  const [params] = useSearchParams();
  const agentId = params.get('id')?.trim() ?? '';
  return <Navigate to={agentLaunchPath(agentId)} replace />;
}
