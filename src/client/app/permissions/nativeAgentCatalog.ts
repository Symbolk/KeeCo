import type { ExternalAgentProvider } from '@keeco/contracts';
import { apiCommand } from '../../shared/api';

export { externalAgentNames as nativeAgentNames } from '@keeco/contracts';
export async function loadNativeAgentCatalog(provider: ExternalAgentProvider) {
  const result = await apiCommand<{
    provider: ExternalAgentProvider;
    projectIds: string[];
    sessionCount: number;
    truncated: boolean;
  }>(`/api/v1/external-agents/${provider}/catalog/sync`, {});
  window.dispatchEvent(new Event('keeco-projects-changed'));
  window.dispatchEvent(new Event('keeco-session-metadata-changed'));
  return result;
}
