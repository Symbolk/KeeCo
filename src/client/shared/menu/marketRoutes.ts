import { interfaceCopy } from '../interfaceCopy';

export const marketRootPath = '/market';
export const marketAgentsPath = '/market/agents';
export const marketAgentEditorPath = '/market/agent';
export const marketModelsPath = '/market/models';
export const marketPluginsPath = '/market/plugins';
export const marketSkillsPath = '/market/skills';
export const marketWorkflowsPath = '/market/workflows';
export const marketWorkflowEditorPath = '/market/workflow';
export const marketSkillDetailPath = '/market/skill';
export const marketPluginDetailPath = '/market/plugin';

export type MarketplaceTab = 'agents' | 'models' | 'plugins' | 'skills' | 'workflows';

export const marketplaceTabs: Array<{ key: MarketplaceTab; label: string }> = [
  { key: 'agents', label: '智能体' },
  { key: 'models', label: '模型' },
  { key: 'plugins', label: '插件' },
  { key: 'skills', label: '技能' },
  { key: 'workflows', label: '工作流' }
];

export const marketplaceTabItems = marketplaceTabs.map((tab) => ({
  key: tab.key,
  label: tab.label
}));

export function marketplaceTabFromKey(value: string | null | undefined): MarketplaceTab {
  if (
    value === 'agents' ||
    value === 'models' ||
    value === 'plugins' ||
    value === 'skills' ||
    value === 'workflows'
  ) {
    return value;
  }
  return 'agents';
}

export function marketPathForTab(tab: MarketplaceTab): string {
  if (tab === 'models') return marketModelsPath;
  if (tab === 'plugins') return marketPluginsPath;
  if (tab === 'skills') return marketSkillsPath;
  if (tab === 'workflows') return marketWorkflowsPath;
  return marketAgentsPath;
}

export function marketplaceTabFromPath(pathname: string): MarketplaceTab {
  if (pathname === marketRootPath) return 'agents';
  if (pathname === marketModelsPath || pathname.startsWith(`${marketModelsPath}/`)) {
    return 'models';
  }
  if (
    pathname === marketPluginsPath ||
    pathname === marketPluginDetailPath ||
    pathname.startsWith(`${marketPluginsPath}/`)
  ) {
    return 'plugins';
  }
  if (pathname === marketAgentEditorPath || pathname.startsWith(`${marketAgentEditorPath}/`)) {
    return 'agents';
  }
  if (
    pathname === marketSkillsPath ||
    pathname === marketSkillDetailPath ||
    pathname.startsWith(`${marketSkillsPath}/`)
  ) {
    return 'skills';
  }
  if (
    pathname === marketWorkflowsPath ||
    pathname === marketWorkflowEditorPath ||
    pathname.startsWith(`${marketWorkflowsPath}/`)
  ) {
    return 'workflows';
  }
  return 'agents';
}

export function marketAgentEditorHref(agentId?: string): string {
  return agentId
    ? `${marketAgentEditorPath}?id=${encodeURIComponent(agentId)}`
    : marketAgentEditorPath;
}

export function marketWorkflowEditorHref(workflowId?: string): string {
  return workflowId
    ? `${marketWorkflowEditorPath}?id=${encodeURIComponent(workflowId)}`
    : marketWorkflowEditorPath;
}

export function marketWorkflowCreateHref(): string {
  return `${marketWorkflowsPath}?create=workflow`;
}

export function isMarketPath(pathname: string): boolean {
  return pathname === marketRootPath || pathname.startsWith(`${marketRootPath}/`);
}

export function isMarketAuthoringPath(pathname: string): boolean {
  return pathname === marketAgentEditorPath || pathname === marketWorkflowEditorPath;
}

/** Dedicated create/edit/view surfaces that drop the app business sidebar. */
export function isMarketFocusedSurfacePath(pathname: string): boolean {
  return (
    isMarketAuthoringPath(pathname) ||
    pathname === marketSkillDetailPath ||
    pathname === '/market/agents/detail' ||
    pathname === '/market/models/detail' ||
    pathname === '/market/workflows/detail' ||
    pathname === marketPluginDetailPath
  );
}

const creatorCenterPath = '/market/creator';

/**
 * Where the agent editor's back arrow leads: the market page that opened it, read from its path.
 * Only a market page is eligible; never a caller-supplied address.
 */
export function marketAgentBack(returnTo: { pathname?: unknown; search?: unknown } | undefined) {
  const pathname = typeof returnTo?.pathname === 'string' ? returnTo.pathname : '';
  if (!pathname.startsWith('/market/') || pathname.includes('..')) return undefined;
  const search =
    typeof returnTo?.search === 'string' && returnTo.search.startsWith('?') ? returnTo.search : '';
  return {
    href: pathname + search,
    label: interfaceCopy(
      pathname === creatorCenterPath
        ? '返回创作者中心'
        : pathname === marketAgentsPath
          ? '返回智能体列表'
          : '返回目录'
    )
  };
}
