export interface LegacyManagementLocation {
  pathname: string;
  search?: string;
  hash?: string;
}

/**
 * Management sites now live directly at `/tenant` and `/center`. Preserve old
 * `/admin/...` and `/platform/...` bookmarks without mounting either site in
 * the user-home layout.
 */
export function legacyManagementSurfaceHref({
  pathname,
  search = '',
  hash = ''
}: LegacyManagementLocation): string {
  let destination: string;

  if (pathname === '/admin' || pathname === '/admin/') {
    destination = '/tenant';
  } else if (/^\/admin\/tenant(?:\/|$)/.test(pathname)) {
    destination = pathname.slice('/admin'.length);
  } else if (/^\/admin\/center(?:\/|$)/.test(pathname)) {
    destination = pathname.slice('/admin'.length);
  } else if (pathname === '/platform' || pathname === '/platform/') {
    destination = '/center';
  } else if (pathname.startsWith('/platform/')) {
    destination = `/center/${pathname.slice('/platform/'.length)}`;
  } else {
    destination = '/tenant';
  }

  return `${destination.replace(/\/$/, '')}${search}${hash}`;
}
