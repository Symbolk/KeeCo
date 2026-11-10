import { tenantRoute } from '../../routing';

export function modelDetailPath(tenantId: string, modelId: string): string {
  return tenantRoute(tenantId, 'models', { id: modelId });
}

/** Open the model advanced detail page in a new browser tab. */
export function openModelDetailInNewTab(tenantId: string, modelId: string): void {
  const path = modelDetailPath(tenantId, modelId);
  window.open(path, '_blank', 'noopener,noreferrer');
}
