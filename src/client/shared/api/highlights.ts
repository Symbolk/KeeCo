/** Highlights (重点) client API — thin wrappers over the /api/v1 surface. */
import { apiCommand, apiGet, apiRequest } from './client';
import type {
  CreateHighlight,
  EditHighlight,
  HighlightListPage,
  HighlightView,
  HighlightsDiscoveryStatus
} from '@keeco/contracts';

const BASE = '/api/v1';

export interface HighlightListOptions {
  origin?: 'all' | 'mine' | 'system';
  type?: HighlightView['type'];
  projectId?: string;
  q?: string;
  includeDismissed?: boolean;
  status?: 'active' | 'dismissed' | 'all';
  hidden?: 'visible' | 'hidden' | 'all';
  limit?: number;
  cursor?: string;
}

export function listPersonalHighlights(
  options: HighlightListOptions = {}
): Promise<HighlightListPage> {
  return apiGet<HighlightListPage>(`${BASE}/highlights`, {
    query: clean({
      origin: options.origin,
      hidden: options.hidden,
      status: options.status,
      type: options.type,
      projectId: options.projectId,
      q: options.q,
      includeDismissed: options.includeDismissed ? 'true' : undefined,
      limit: options.limit ? String(options.limit) : undefined,
      cursor: options.cursor
    })
  });
}

export function listSessionHighlights(
  sessionId: string,
  options: HighlightListOptions = {}
): Promise<HighlightListPage> {
  return apiGet<HighlightListPage>(`${BASE}/sessions/${encodeURIComponent(sessionId)}/highlights`, {
    query: clean({ ...options, includeDismissed: options.includeDismissed ? 'true' : undefined })
  });
}

export function sessionHighlightsCount(sessionId: string): Promise<number> {
  return apiGet<number>(`${BASE}/sessions/${encodeURIComponent(sessionId)}/highlights/count`);
}

export function listProjectHighlights(
  projectId: string,
  options: HighlightListOptions = {}
): Promise<HighlightListPage> {
  return apiGet<HighlightListPage>(`${BASE}/projects/${encodeURIComponent(projectId)}/highlights`, {
    query: clean({ ...options, includeDismissed: options.includeDismissed ? 'true' : undefined })
  });
}

export function getHighlightsDiscoveryStatus(sessionId?: string): Promise<{
  canManage?: boolean;
  discovery: HighlightsDiscoveryStatus | { memory: null; approvals: null; semantic: null };
}> {
  return apiGet(
    sessionId
      ? `${BASE}/sessions/${encodeURIComponent(sessionId)}/highlights/discovery`
      : `${BASE}/highlights/discovery-status`
  );
}

export function createHighlight(input: CreateHighlight): Promise<HighlightView> {
  return apiCommand<HighlightView>(`${BASE}/highlights`, input);
}

export function editHighlight(id: string, input: EditHighlight): Promise<HighlightView> {
  return apiRequest<HighlightView>(`${BASE}/highlights/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input
  });
}

export function dismissHighlight(id: string): Promise<HighlightView> {
  return apiCommand<HighlightView>(`${BASE}/highlights/${encodeURIComponent(id)}/dismiss`, {});
}

export function restoreHighlight(id: string): Promise<HighlightView> {
  return apiCommand<HighlightView>(`${BASE}/highlights/${encodeURIComponent(id)}/restore`, {});
}

export function setHighlightHidden(id: string, hidden: boolean): Promise<void> {
  return apiCommand(
    `${BASE}/highlights/${encodeURIComponent(id)}/${hidden ? 'hide' : 'unhide'}`,
    {}
  );
}

export function setHighlightPinned(id: string, pinned: boolean): Promise<void> {
  return apiCommand(`${BASE}/highlights/${encodeURIComponent(id)}/${pinned ? 'pin' : 'unpin'}`, {});
}

export function setHighlightFeatured(id: string, featured: boolean): Promise<void> {
  return apiCommand(
    `${BASE}/highlights/${encodeURIComponent(id)}/${featured ? 'feature' : 'unfeature'}`,
    {}
  );
}

function clean(query: Record<string, unknown>): Record<string, string> {
  const entries = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => [key, String(value)] as const);
  return Object.fromEntries(entries);
}

export const retryHighlightsDiscovery = (sessionId: string) =>
  apiCommand(`${BASE}/sessions/${encodeURIComponent(sessionId)}/highlights/discovery/retry`, {});
export const configureHighlightsDiscovery = (sessionId: string, enabled: boolean) =>
  apiCommand(`${BASE}/sessions/${encodeURIComponent(sessionId)}/highlights/discovery/configure`, {
    enabled
  });
