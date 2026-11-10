/** Deck home and durable Collaboration URLs for the app Agent workbench. */

export function isDeckHomePath(pathname: string): boolean {
  return pathname === '/' || pathname === '/agent';
}

function queryString(id?: string, collaborationId?: string): string {
  const parts: string[] = [];
  if (id) parts.push(`id=${id}`);
  if (collaborationId) parts.push(`cid=${collaborationId}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export function agentHomePath(pathname: string, searchParams: URLSearchParams): string {
  const id = searchParams.get('id')?.trim();
  if (id) return `/agent${queryString(id)}`;
  if (pathname === '/agent' || pathname.startsWith('/agent/')) return '/agent';
  return '/agent';
}

export function agentCollaborationPath(
  collaborationId: string,
  searchParams: URLSearchParams
): string {
  const cid = collaborationId.trim();
  const id = searchParams.get('id')?.trim();
  if (id) return `/agent${queryString(id, cid)}`;
  return `/${queryString(undefined, cid)}`;
}
