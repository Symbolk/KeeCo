import type { StandardPluginService } from '@keeco/plugin-platform';
import type { HostBundle } from './builtin-bundles.js';
import { standardPluginCatalogEntry } from './standard-plugin-catalog-entry.js';
import type { SearchRow } from './workspace-search.js';

export async function searchStandardPlugins(
  service: Pick<StandardPluginService, 'listRevisions'> | null | undefined,
  bundles: readonly HostBundle[],
  actor: { tenantId: string; userId: string },
  language: 'zh' | 'en',
  query: string,
  take: number
): Promise<SearchRow[]> {
  if (!service) throw new Error('plugin_search_unavailable');
  const revisions = await service.listRevisions({
    tenantId: actor.tenantId,
    subjectId: actor.userId,
    subjectKind: 'user'
  });
  const lang = language === 'zh' ? 'zh-CN' : 'en';
  const localize = (value: string | Record<string, string | undefined>) =>
    typeof value === 'string' ? value : (value[lang] ?? value['zh-CN'] ?? '');
  const seen = new Set<string>();
  const rows: SearchRow[] = [];
  // listRevisions returns the newest version first for each package.
  for (const revision of revisions) {
    if (seen.has(revision.packageKey)) continue;
    seen.add(revision.packageKey);
    const entry = standardPluginCatalogEntry(revision, bundles);
    const title = localize(entry.name) || revision.packageKey;
    const summary = localize(entry.summary);
    const titleMatch = title.toLocaleLowerCase().includes(query);
    if (
      !titleMatch &&
      ![summary, revision.packageKey, ...entry.components.map((c) => c.name)].some((value) =>
        value.toLocaleLowerCase().includes(query)
      )
    )
      continue;
    rows.push({
      id: revision.packageId,
      scope: revision.packageKey,
      kind: 'standard-plugin',
      title,
      excerpt: summary.slice(0, 180),
      location: language === 'zh' ? '插件' : 'Plugins',
      updated_at: new Date(revision.createdAt),
      matched_field: titleMatch ? 'title' : 'content'
    });
  }
  return rows
    .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime() || a.id.localeCompare(b.id))
    .slice(0, take);
}
