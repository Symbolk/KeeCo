export interface LegacyManagementLocation {
  pathname: string;
  search?: string;
  hash?: string;
}

/**
 * Old `/admin/...` bookmarks leave the user-home layout. `/platform` and
 * `/console` are the current entries; `/center` and `/tenant` stay reachable.
 */
export function legacyManagementSurfaceHref({
  pathname,
  search = '',
  hash = ''
}: LegacyManagementLocation): string {
  let destination: string;

  if (pathname === '/admin' || pathname === '/admin/') {
    destination = '/console';
  } else if (/^\/admin\/tenant(?:\/|$)/.test(pathname)) {
    destination = `/console${pathname.slice('/admin/tenant'.length)}`;
  } else if (/^\/admin\/center(?:\/|$)/.test(pathname)) {
    destination = `/platform${pathname.slice('/admin/center'.length)}`;
  } else if (pathname === '/platform' || pathname.startsWith('/platform/')) {
    destination = pathname;
  } else if (pathname === '/console' || pathname.startsWith('/console/')) {
    destination = pathname;
  } else {
    destination = '/console';
  }

  return `${destination.replace(/\/$/, '')}${search}${hash}`;
}
