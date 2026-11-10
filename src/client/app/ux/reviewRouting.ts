/** The UX entry mounts the real application, and exists only in development. */
export function uxReviewBasename(pathname: string, development: boolean) {
  return development && (pathname === '/ux' || pathname.startsWith('/ux/')) ? '/ux' : undefined;
}
