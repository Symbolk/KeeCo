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

/** Keep /platform and /console on the prefix the operator entered. */
export function rebaseAdminHref(href: string, pathname: string): string {
  const hashAt = href.indexOf('#');
  const hash = hashAt >= 0 ? href.slice(hashAt) : '';
  const withoutHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const queryAt = withoutHash.indexOf('?');
  const path = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  const query = queryAt >= 0 ? withoutHash.slice(queryAt) : '';
  let next = path;
  if (pathname === '/platform' || pathname.startsWith('/platform/')) {
    if (path === '/center' || path.startsWith('/center/')) {
      next = `/platform${path.slice('/center'.length)}`;
    }
  } else if (pathname === '/console' || pathname.startsWith('/console/')) {
    if (path === '/tenant' || path.startsWith('/tenant/')) {
      next = `/console${path.slice('/tenant'.length)}`;
    }
  }
  return `${next}${query}${hash}`;
}

/** Menu identities stay on the original /center and /tenant paths. */
export function canonicalAdminPathname(pathname: string): string {
  if (pathname === '/platform' || pathname.startsWith('/platform/')) {
    return `/center${pathname.slice('/platform'.length)}`;
  }
  if (pathname === '/console' || pathname.startsWith('/console/')) {
    return `/tenant${pathname.slice('/console'.length)}`;
  }
  return pathname;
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
