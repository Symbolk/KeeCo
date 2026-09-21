import { lazy } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { RequireAnyPermission, RequirePermission } from '@tlaic/shared/auth/core';
import { ExternalRedirect } from '@tlaic/shared/auth';
import { useAdminRouteQuery, withRouteQuery } from './routing';

// Shells
const CenterLayout = lazy(() => import('./shells/CenterLayout'));
const TenantLayout = lazy(() => import('./shells/TenantLayout'));

// Utilities
const ForbiddenPage = lazy(() => import('./pages/forbidden/ForbiddenPage'));

// Center
const TenantsPage = lazy(() => import('./pages/center/TenantsPage'));
const OverviewDashboardPage = lazy(() => import('./pages/center/OverviewDashboardPage'));
const RiskTodoPage = lazy(() => import('./pages/center/RiskTodoPage'));
const CenterInstancesRuntimePage = lazy(() => import('./pages/center/InstancesRuntimePage'));
const CenterSandboxesPage = lazy(() => import('./pages/center/SandboxesPage'));
const CapacityDashboardPage = lazy(() => import('./pages/center/CapacityDashboardPage'));
const CenterObservabilityAlertsPage = lazy(() => import('./pages/center/ObservabilityAlertsPage'));
const CenterRuntimeEventsPage = lazy(() => import('./pages/center/RuntimeEventsPage'));
const PlatformAuditPage = lazy(() => import('./pages/center/PlatformAuditPage'));
const PlatformUsagePage = lazy(() => import('./pages/center/PlatformUsagePage'));
const BrandingPage = lazy(() => import('./pages/center/BrandingPage'));
const LoginHostsPage = lazy(() => import('./pages/center/LoginHostsPage'));
const ModelSpecsPage = lazy(() => import('./pages/center/ModelSpecsPage'));

// Workspace
const OverviewPage = lazy(() => import('./pages/tenant/OverviewPage'));
const TenantTeamsPage = lazy(() => import('./pages/tenant/TeamsPage'));
const UserManagementPage = lazy(() => import('./pages/tenant/UserManagementPage'));
const LoginEventsPage = lazy(() => import('./pages/tenant/LoginEventsPage'));
const EndpointsPage = lazy(() => import('./pages/tenant/EndpointsPage'));
const ModelsPage = lazy(() => import('./pages/tenant/ModelsPage'));
const ModelCatalogCreatePage = lazy(() => import('./pages/tenant/ModelCatalogCreatePage'));
const TagsPage = lazy(() => import('./pages/tenant/TagsPage'));
const AgentCenterPage = lazy(() => import('./pages/tenant/AgentCenterPage'));
const AgentWorkbenchPage = lazy(() => import('./pages/tenant/agents/AgentWorkbenchPage'));
const AgentImportStudioPage = lazy(() => import('./pages/tenant/agents/AgentImportStudioPage'));
const WorkflowListPage = lazy(() => import('./pages/tenant/agents/WorkflowListPage'));
const AgentObservabilityPage = lazy(() => import('./pages/tenant/agents/AgentObservabilityPage'));
const PluginsPage = lazy(() => import('./pages/tenant/PluginsPage'));
const SkillsPage = lazy(() => import('./pages/tenant/SkillsPage'));
const WebSearchPolicyPage = lazy(() => import('./pages/tenant/WebSearchPolicyPage'));
const TenantInstancesRuntimePage = lazy(() => import('./pages/tenant/InstancesRuntimePage'));
const TenantSandboxesPage = lazy(() => import('./pages/tenant/SandboxesPage'));
const TenantCapacitySchedulingPage = lazy(() => import('./pages/tenant/CapacitySchedulingPage'));
const UsagePage = lazy(() => import('./pages/tenant/UsagePage'));
const ExchangeRatesPage = lazy(() => import('./pages/tenant/ExchangeRatesPage'));
const GatewayRequestTracesPage = lazy(() => import('./pages/tenant/GatewayRequestTracesPage'));
const TraceDetailPage = lazy(() => import('./pages/tenant/TraceDetailPage'));
const SpanDetailPage = lazy(() => import('./pages/tenant/SpanDetailPage'));
const GatewayRequestsRedirect = lazy(() => import('./pages/tenant/GatewayRequestsRedirect'));
const GatewaySecurityPolicyPage = lazy(() => import('./pages/tenant/GatewaySecurityPolicyPage'));
const QuotasPage = lazy(() => import('./pages/tenant/QuotasPage'));
const TenantObservabilityAlertsPage = lazy(() => import('./pages/tenant/ObservabilityAlertsPage'));
const TenantRuntimeEventsPage = lazy(() => import('./pages/tenant/RuntimeEventsPage'));
const TenantRiskTodoPage = lazy(() => import('./pages/tenant/RiskTodoPage'));
const AuditPage = lazy(() => import('./pages/tenant/AuditPage'));
const EnterpriseIntegrationPage = lazy(() => import('./pages/tenant/EnterpriseIntegrationPage'));
const DefaultPasswordPage = lazy(() => import('./pages/tenant/DefaultPasswordPage'));
const SpeechRecognitionPage = lazy(() => import('./pages/tenant/SpeechRecognitionPage'));

/** Permission-gated management routes mounted directly by the unified app router. */
export const adminRouteChildren: RouteObject[] = [
  { path: '/forbidden', element: <ForbiddenPage /> },
  {
    path: '/center',
    element: (
      // The center shell admits any center operator (workspace manager OR
      // platform auditor); each page applies its own stricter guard below.
      <RequireAnyPermission
        perms={['tenant.manage', 'platform.catalog.manage', 'platform.audit.view']}
      >
        <CenterLayout />
      </RequireAnyPermission>
    ),
    children: [
      {
        index: true,
        element: (
          <RequirePermission perm="tenant.manage">
            <OverviewDashboardPage />
          </RequirePermission>
        )
      },
      {
        path: 'risks',
        element: (
          <RequireAnyPermission perms={['tenant.manage', 'platform.audit.view']}>
            <RiskTodoPage />
          </RequireAnyPermission>
        )
      },
      {
        path: 'workspaces',
        element: (
          <RequirePermission perm="tenant.manage">
            <TenantsPage />
          </RequirePermission>
        )
      },
      { path: 'tenants', element: <Navigate to="../workspaces" replace /> },
      {
        path: 'model-specs',
        element: (
          <RequirePermission perm="platform.catalog.manage">
            <ModelSpecsPage />
          </RequirePermission>
        )
      },
      {
        path: 'instances',
        element: (
          <RequirePermission perm="tenant.manage">
            <CenterInstancesRuntimePage />
          </RequirePermission>
        )
      },
      {
        path: 'sandboxes',
        element: (
          <RequirePermission perm="sandbox.read">
            <CenterSandboxesPage />
          </RequirePermission>
        )
      },
      {
        path: 'capacity',
        element: (
          <RequirePermission perm="tenant.manage">
            <CapacityDashboardPage />
          </RequirePermission>
        )
      },
      {
        path: 'observability',
        element: (
          <RequirePermission perm="tenant.manage">
            <CenterObservabilityAlertsPage />
          </RequirePermission>
        )
      },
      {
        path: 'runtime-events',
        element: (
          <RequirePermission perm="tenant.manage">
            <CenterRuntimeEventsPage />
          </RequirePermission>
        )
      },
      {
        path: 'usage',
        element: (
          <RequirePermission perm="tenant.manage">
            <PlatformUsagePage />
          </RequirePermission>
        )
      },
      {
        path: 'audit',
        element: (
          <RequirePermission perm="platform.audit.view">
            <PlatformAuditPage />
          </RequirePermission>
        )
      },
      {
        path: 'login-hosts',
        element: (
          <RequirePermission perm="tenant.manage">
            <LoginHostsPage />
          </RequirePermission>
        )
      },
      {
        path: 'branding',
        element: (
          <RequirePermission perm="tenant.manage">
            <BrandingPage />
          </RequirePermission>
        )
      },
      {
        path: 'feishu-app',
        element: <Navigate to="../login-hosts" replace />
      }
    ]
  },
  {
    path: '/tenant',
    element: (
      <RequirePermission perm="workspace.access">
        <TenantLayout />
      </RequirePermission>
    ),
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'risks', element: <TenantRiskTodoPage /> },
      { path: 'users', element: <UserManagementPage /> },
      { path: 'login-events', element: <LoginEventsPage /> },
      { path: 'teams', element: <TenantTeamsPage /> },
      // Roles live on the user management page; deep links to /roles land there.
      { path: 'roles', element: <QueryPreservingNavigate to="../users" /> },
      // Legacy /sso deep links land on 企业集成 (channel binding + org sync).
      { path: 'sso', element: <QueryPreservingNavigate to="../enterprise-integration" /> },
      { path: 'enterprise-integration', element: <EnterpriseIntegrationPage /> },
      { path: 'default-password', element: <DefaultPasswordPage /> },
      { path: 'speech-recognition', element: <SpeechRecognitionPage /> },
      // The old tenant Settings page was dissolved; its sections became
      // dedicated routes. Keep the redirect for stale links.
      { path: 'settings', element: <TenantSettingsRedirect /> },
      { path: 'endpoints', element: <EndpointsPage /> },
      { path: 'models/new', element: <ModelCatalogCreatePage /> },
      { path: 'models', element: <ModelsPage /> },
      { path: 'tags', element: <TagsPage /> },
      { path: 'agent/studio', element: <AgentWorkbenchPage /> },
      { path: 'agent/git-studio', element: <AgentImportStudioPage kind="git" /> },
      { path: 'agent/oci-studio', element: <AgentImportStudioPage kind="oci" /> },
      { path: 'agent/source-studio', element: <AgentImportStudioPage kind="source" /> },
      {
        path: 'agent/sorcestudio',
        element: <QueryPreservingNavigate to="../source-studio" />
      },
      { path: 'workflow', element: <AgentWorkbenchPage /> },
      { path: 'workflows', element: <WorkflowListPage /> },
      { path: 'agent/observability', element: <AgentObservabilityPage /> },
      { path: 'agent', element: <AgentCenterPage /> },
      { path: 'plugins', element: <PluginsPage /> },
      { path: 'skills', element: <SkillsPage /> },
      { path: 'websearch', element: <WebSearchPolicyPage /> },
      {
        path: 'runtime-policy',
        element: <QueryPreservingNavigate to="../sandboxes" />
      },
      { path: 'instances', element: <TenantInstancesRuntimePage /> },
      {
        path: 'sandboxes',
        element: (
          <RequirePermission perm="sandbox.read" fallback={<QueryPreservingNavigate to=".." />}>
            <TenantSandboxesPage />
          </RequirePermission>
        )
      },
      { path: 'capacity', element: <TenantCapacitySchedulingPage /> },
      { path: 'usage', element: <UsagePage /> },
      { path: 'exchange-rates', element: <ExchangeRatesPage /> },
      { path: 'traces', element: <GatewayRequestTracesPage /> },
      { path: 'traces/span', element: <SpanDetailPage /> },
      { path: 'traces/detail', element: <TraceDetailPage /> },
      { path: 'gateway-requests', element: <GatewayRequestsRedirect /> },
      {
        path: 'gateway-security',
        element: (
          <RequirePermission perm="api.manage" fallback={<QueryPreservingNavigate to=".." />}>
            <GatewaySecurityPolicyPage />
          </RequirePermission>
        )
      },
      { path: 'quotas', element: <QuotasPage /> },
      { path: 'observability', element: <TenantObservabilityAlertsPage /> },
      { path: 'runtime-events', element: <TenantRuntimeEventsPage /> },
      { path: 'audit', element: <AuditPage /> }
    ]
  }
];

function QueryPreservingNavigate({
  to,
  query
}: {
  to: string;
  query?: Record<string, string | undefined>;
}) {
  const location = useLocation();
  return <Navigate to={withRouteQuery(`${to}${location.search}`, query)} replace />;
}

const legacyGlobalSettingsRedirects: Record<string, string> = {
  appearance: '/settings?section=appearance',
  account: '/settings?section=account',
  about: '/settings?section=about',
  'help-feedback': '/settings?section=access'
};

/** Route the dissolved tenant Settings sections to their new pages. */
function TenantSettingsRedirect() {
  const { tid, section } = useAdminRouteQuery();
  const legacyTarget = legacyGlobalSettingsRedirects[section];
  if (legacyTarget) {
    return <ExternalRedirect to={legacyTarget} />;
  }
  const target =
    section === 'default-initial-password'
      ? '../default-password'
      : section === 'speech-recognition'
        ? '../speech-recognition'
        : '../enterprise-integration';
  return <Navigate to={withRouteQuery(target, { tid })} replace />;
}
