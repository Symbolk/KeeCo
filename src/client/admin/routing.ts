import { useMatches, useSearchParams } from 'react-router-dom';
import { useContext } from 'react';
import { ManagementScopeContext } from '../shared/auth/ManagementScopeContext';

export interface AdminRouteQuery {
  tid?: string;
  team?: string;
  request?: string;
  span?: string;
  section?: string;
  host?: string;
}

export function withRouteQuery(
  path: string,
  values: Record<string, string | undefined | null> = {}
): string {
  const separator = path.indexOf('?');
  const pathname = separator >= 0 ? path.slice(0, separator) : path;
  const params = new URLSearchParams(separator >= 0 ? path.slice(separator + 1) : '');
  for (const [key, value] of Object.entries(values)) {
    const normalized = value?.trim();
    if (normalized) params.set(key, normalized);
  }
  const query = params.toString().replace(/\+/g, '%20');
  return query ? `${pathname}?${query}` : pathname;
}

export function tenantRoute(
  tenantId: string,
  suffix = '',
  values: Record<string, string | undefined | null> = {}
): string {
  const normalizedSuffix = suffix ? `/${suffix.replace(/^\/+/, '')}` : '';
  return withRouteQuery(`/tenant${normalizedSuffix}`, { tid: tenantId, ...values });
}

export function useAdminRouteQuery(): Required<AdminRouteQuery> {
  const [params] = useSearchParams();
  const managementScope = useContext(ManagementScopeContext);
  return {
    tid: params.get('tid')?.trim() || managementScope?.tenantId || '',
    team: params.get('team')?.trim() || '',
    request: params.get('request')?.trim() || '',
    span: params.get('span')?.trim() || '',
    section: params.get('section')?.trim() || '',
    host: params.get('host')?.trim() || ''
  };
}

/** The route owns detail/editor names; ordinary list pages use their menu label. */
export function useAdminPageTitle() {
  const matches = useMatches();
  const [params] = useSearchParams();
  const handle = matches.at(-1)?.handle as
    { adminPageTitle?: string | ((params: URLSearchParams) => string | undefined) } | undefined;
  return typeof handle?.adminPageTitle === 'function'
    ? handle.adminPageTitle(params)
    : handle?.adminPageTitle;
}
