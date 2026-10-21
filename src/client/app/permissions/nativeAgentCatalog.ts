import type { ExternalAgentProvider } from '@keeco/contracts';
import { apiCommand } from '../../shared/api';

export const nativeAgentNames: Record<ExternalAgentProvider, string> = {
  codex: 'Codex',
  'claude-code': 'Claude Code',
  opencode: 'OpenCode',
  zcode: 'ZCode',
  workbuddy: 'WorkBuddy',
  'deepseek-harness': 'DeepSeek Harness',
  openclaw: 'OpenClaw',
  'hermes-agent': 'Hermes Agent'
};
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
