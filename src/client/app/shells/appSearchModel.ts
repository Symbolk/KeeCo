import { agentLaunchPath } from '../agentLaunchNavigation';
import { agentCollaborationPath } from '../pages/agentCollaborationRoute';
import { marketPluginHref, marketSkillHref } from '../pages/marketRoutes';

export type AppSearchKind = 'collaboration' | 'agent' | 'skill' | 'plugin';

export interface AppSearchItem {
  kind: AppSearchKind;
  id: string;
  title: string;
  description?: string;
  href: string;
}

export const appSearchSectionOrder: AppSearchKind[] = ['collaboration', 'agent', 'skill', 'plugin'];

export const appSearchSectionLabels: Record<AppSearchKind, string> = {
  collaboration: '最近协作',
  agent: '智能体',
  skill: '技能',
  plugin: '插件'
};

export const appSearchLimits = {
  collaboration: 8,
  marketplace: 6
} as const;

export function matchesAppSearch(haystacks: Array<string | undefined>, keyword: string): boolean {
  const query = keyword.trim().toLocaleLowerCase();
  if (!query) return true;
  return haystacks.some((value) => (value ?? '').toLocaleLowerCase().includes(query));
}

export function appCollaborationSearchHref(
  collaborationId: string,
  searchParams: URLSearchParams
): string {
  return agentCollaborationPath(collaborationId, searchParams);
}

export function appAgentSearchHref(agentId: string): string {
  return agentLaunchPath(agentId);
}

export function appSkillSearchHref(skillId: string): string {
  return marketSkillHref(skillId);
}

export function appPluginSearchHref(pluginId: string): string {
  return marketPluginHref(pluginId);
}

export function selectAppSearchItems<T>(
  items: T[],
  keyword: string,
  fields: (item: T) => Array<string | undefined>,
  mapItem: (item: T) => AppSearchItem,
  limit: number
): AppSearchItem[] {
  return items
    .filter((item) => matchesAppSearch(fields(item), keyword))
    .slice(0, limit)
    .map(mapItem);
}

export function groupAppSearchItems(
  items: AppSearchItem[]
): Array<{ kind: AppSearchKind; label: string; items: AppSearchItem[] }> {
  return appSearchSectionOrder
    .map((kind) => ({
      kind,
      label: appSearchSectionLabels[kind],
      items: items.filter((item) => item.kind === kind)
    }))
    .filter((section) => section.items.length > 0);
}
