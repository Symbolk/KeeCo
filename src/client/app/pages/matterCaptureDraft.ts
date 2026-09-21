import type { CaptureMatterRequest } from '@tlaic/shared/api';

export function matterCaptureDraftKey(
  userId: string | undefined,
  collaborationId: string,
  tenantId?: string
) {
  return `matter-capture:v1:${[tenantId ?? '', userId ?? '', collaborationId].map(encodeURIComponent).join(':')}`;
}

// The reviewed request is retained across a refresh after an uncertain response.
// Retrying must send the same body and key, even if the latest Run has changed.
export function readMatterCaptureDraft(key: string): CaptureMatterRequest | undefined {
  try {
    const body: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!body || typeof body !== 'object') return;
    const item = body as Partial<CaptureMatterRequest>;
    if (
      typeof item.requestKey === 'string' &&
      typeof item.collaborationId === 'string' &&
      typeof item.title === 'string' &&
      (item.memory === undefined || typeof item.memory === 'string') &&
      (item.description === undefined || typeof item.description === 'string')
    )
      return item as CaptureMatterRequest;
  } catch {
    // A new submission still has to persist successfully before reaching the API.
  }
}
