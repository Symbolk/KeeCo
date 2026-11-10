import type {
  AdminNavigationGroupKey,
  AdminNavigationItemDefinition,
  AdminNavigationView
} from './navigation';
import { withRouteQuery } from './routing';

const docsSectionByGroup: Record<AdminNavigationGroupKey, string> = {
  workbench: 'workbench',
  'ai-resources': 'ai-resources',
  'public-infrastructure': 'infrastructure',
  'agent-apps': 'agent-apps',
  organization: 'organization',
  operations: 'operations',
  'cost-governance': 'governance',
  'security-audit': 'security',
  'platform-settings': 'settings'
};

const docsSlugOverrides: Record<AdminNavigationView, Record<string, string>> = {
  center: {
    tenants: 'workspaces'
  },
  tenant: {
    'enterprise-integration': 'enterprise-auth',
    'session-monitor': 'agent-runtime-observability'
  }
};

export function buildAdminDocsHref(
  item: Pick<AdminNavigationItemDefinition, 'group' | 'key' | 'view' | 'to'>
): string {
  const section = docsSectionByGroup[item.group];
  const slug = docsSlugOverrides[item.view][item.key] ?? item.key;
  const tenantId =
    item.view === 'tenant'
      ? new URLSearchParams(item.to.split('?', 2)[1] ?? '').get('tid')
      : undefined;
  const docsRoot = item.view === 'center' ? '/docs/platform' : '/docs/admin';
  return withRouteQuery(`${docsRoot}/${section}/${slug}`, { tid: tenantId });
}

export function resolveAdminDocsHref(
  pathname: string,
  activeItem: Pick<AdminNavigationItemDefinition, 'group' | 'key' | 'view' | 'to'> | undefined
): string | undefined {
  if (/^\/tenant(?:\/[^/]+)?\/runtime-policy\/?$/.test(pathname)) {
    return withRouteQuery('/docs/admin/operations/sandboxes', {
      tid: activeItem ? tenantIdFromNavigation(activeItem) : undefined
    });
  }
  return activeItem ? buildAdminDocsHref(activeItem) : undefined;
}

function tenantIdFromNavigation(
  item: Pick<AdminNavigationItemDefinition, 'view' | 'to'>
): string | undefined {
  return item.view === 'tenant'
    ? (new URLSearchParams(item.to.split('?', 2)[1] ?? '').get('tid') ?? undefined)
    : undefined;
}
