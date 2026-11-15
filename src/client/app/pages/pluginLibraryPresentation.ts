import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { isProductTagLabel, productTagLabel } from '@keeco/components/basic/ProductTags';
import {
  lingjiHostProduct,
  lingjiEntries,
  type LingjiEntry,
  pluginProductTags
} from '../plugins/catalog/pluginProductTags';
export type Localized = string | Record<string, string>;
type Feature = { key: string; name: Localized; summary: Localized };
export type PluginPackage = {
  resource?: import('@keeco/shared/api/pluginResources').PluginResourceDetail;
  sharesMcpTools?: boolean;
  builtin?: string;
  hostKey?: string;
  command?: string;
  documentationFiles?: import('@keeco/contracts').PluginDocumentationFile[];
  name?: Localized;
  summary?: Localized;
  publisher?: string;
  tags?: string[];
  generatedBy?: string;
  features?: Feature[];
  contents?: {
    tools: string[];
    skills: Feature[];
    agents?: Feature[];
    templateLibrary?: string;
  };
  localAccounts?: boolean;
  calendarSource?: string;
  enterpriseId?: string;
  packageId: string;
  packageKey: string;
  originalVersion: string | null;
  digest: string;
  components: { id: string; name: string; kind: string }[];
};
export type BuiltinOffer = Partial<PluginPackage> & {
  key: string;
  packageKey: string;
  digest: string;
  version: string | null;
};
export const groups = {
  connections: '连接与日程',
  collaboration: '内容与协作',
  tasks: '会议与任务',
  commands: '会话指令',
  other: '其他插件'
} as const;
export const catalogGroups = { lingji: '灵玑专区', builtin: 'KeeCo 内置', ...groups } as const;

export function suppliesCategory(
  pkg: Pick<PluginPackage, 'components' | 'contents' | 'sharesMcpTools'>,
  category: import('../workspace/capabilitySections').CatalogCategory
) {
  switch (category) {
    case 'skills':
      return (
        !!pkg.contents?.skills.length ||
        pkg.components.some((c) => c.kind === 'agent-skill' || c.kind === 'skill')
      );
    case 'agents':
      return (
        !!pkg.contents?.agents?.length ||
        pkg.components.some((c) => c.kind === 'agent' || c.kind === 'agent-adapter')
      );
    case 'mcp':
      return !!pkg.sharesMcpTools || pkg.components.some((c) => c.kind === 'mcp-server');
    case 'plugins':
      return true;
  }
}

export function packageProductTags(pkg: PluginPackage) {
  const host = pkg.hostKey ?? pkg.builtin;
  return pluginProductTags(!!(host || pkg.command), host === 'data' || !!lingjiHostProduct(host));
}

export function packageKeywords(pkg: PluginPackage) {
  return (pkg.tags ?? []).filter(
    (keyword) => !isProductTagLabel(keyword) || (keyword === '灵玑' && pkg.generatedBy === 'Klein')
  );
}

export function catalogGroup(pkg: PluginPackage): keyof typeof catalogGroups {
  const host = pkg.hostKey ?? pkg.builtin;
  if (lingjiHostProduct(host)) return 'lingji';
  if (host || pkg.command) return 'builtin';
  return pluginGroup(pkg);
}

type CatalogRow = { name: string; pkg: PluginPackage } | { name: string; preview: LingjiEntry };

export function pluginLibrarySections(
  packages: PluginPackage[],
  language: string,
  installedOnly: boolean,
  group: string | null,
  search: string,
  includePreviews = true
) {
  const term = search.trim().toLocaleLowerCase();
  const matches = (row: CatalogRow) => {
    if (!('pkg' in row))
      return [row.name, productTagLabel('lingji')].join(' ').toLocaleLowerCase().includes(term);
    const pkg = row.pkg;
    return [
      row.name,
      localText(pkg.name, language),
      pkg.packageKey,
      localText(pkg.summary, language),
      pkg.command,
      ...pkg.components.map((c) => c.name),
      ...(pkg.contents?.skills ?? []).map((c) => localText(c.name, language)),
      ...(pkg.contents?.agents ?? []).map((c) => localText(c.name, language)),
      ...packageProductTags(pkg).map(productTagLabel),
      ...packageKeywords(pkg)
    ]
      .join(' ')
      .toLocaleLowerCase()
      .includes(term);
  };
  const sections = Object.entries(catalogGroups).map(([key, label]) => {
    let rows: CatalogRow[];
    if (key === 'lingji') {
      rows = lingjiEntries(packages, (pkg) => pkg.hostKey ?? pkg.builtin).flatMap(
        ({ entry, item }): CatalogRow[] => {
          const name = copy(entry.name, {}, language);
          if (item) return [{ name, pkg: item }];
          return installedOnly || !includePreviews ? [] : [{ name, preview: entry }];
        }
      );
    } else {
      rows = packages
        .filter((pkg) => catalogGroup(pkg) === key)
        .map((pkg) => ({ name: pluginName(pkg, language), pkg }));
    }
    return { key, label, rows };
  });
  const filters = Object.entries(catalogGroups).filter(
    ([key]) =>
      sections.some((section) => section.key === key && section.rows.length) ||
      packages.some((pkg) => pluginGroup(pkg) === key)
  );
  return {
    filters,
    sections: sections
      .map((section) => ({
        ...section,
        rows: section.rows.filter(
          (row) =>
            (!group || section.key === group || ('pkg' in row && pluginGroup(row.pkg) === group)) &&
            matches(row)
        )
      }))
      .filter((section) => section.rows.length)
  };
}
export function pluginGroup(pkg: PluginPackage): keyof typeof groups {
  const host = pkg.hostKey ?? pkg.builtin ?? '';
  if (
    [
      'calendar',
      'contacts',
      'directory',
      'feishu',
      'enterprise-link',
      'device-link',
      'github',
      'gitee',
      'http-request',
      'tencent-meeting',
      'sms'
    ].includes(host)
  )
    return 'connections';
  if (['agenda', 'todos', 'meeting', 'notifications'].includes(host)) return 'tasks';
  if (['documents', 'data', 'files', 'projects', 'whiteboard', 'sessions', 'photos'].includes(host))
    return 'collaboration';
  if (pkg.components.some((c) => c.kind === 'session-command')) return 'commands';
  return 'other';
}
export function localText(value: Localized | undefined, language: string) {
  return typeof value === 'string'
    ? value
    : (value?.[language] ??
        value?.[language.split('-')[0]!] ??
        value?.['zh-CN'] ??
        value?.en ??
        '');
}
export function pluginName(pkg: PluginPackage, language: string) {
  const showcase = lingjiHostProduct(pkg.hostKey ?? pkg.builtin);
  if (showcase) return copy(showcase.name, {}, language);
  return (
    localText(pkg.name, language) || (pkg.builtin === 'feishu' ? copy('飞书') : pkg.packageKey)
  );
}
/** An offer can be installed before its release is recorded in the owner's package ledger. */
export function pluginCatalog(revisions: PluginPackage[], offers: BuiltinOffer[]): PluginPackage[] {
  const candidates = [
    ...offers.map(
      (offer) =>
        revisions.find((pkg) => pkg.builtin === offer.key && pkg.digest === offer.digest) ?? {
          ...offer,
          builtin: offer.key,
          packageId: '',
          originalVersion: offer.version,
          components: offer.components ?? []
        }
    ),
    ...revisions.filter((pkg) => pkg.hostKey || pkg.command),
    ...revisions
  ];
  const seen = new Set<string>();
  return candidates.filter((pkg) => {
    if (seen.has(pkg.packageKey)) return false;
    seen.add(pkg.packageKey);
    return true;
  });
}
