import { Link } from 'react-router-dom';
import type { AppStoreDetail } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { storeHref } from './appStoreNavigation';

const purposes = [
  {
    key: 'communication',
    label: '办公效率',
    domains: ['agenda', 'meeting', 'sessions', 'todos', 'notifications']
  },
  { key: 'creation', label: '内容创作', domains: ['documents', 'files', 'data', 'whiteboard'] },
  { key: 'development', label: '开发协作', domains: ['projects', 'directory'] }
];

export function matchesStorePurpose(entry: AppStoreDetail, purpose: string | null) {
  if (purpose === 'agent')
    return entry.compositionTypes?.includes('agent') ?? entry.item.kind === 'agent';
  const filter = purposes.find((entry) => entry.key === purpose);
  return (
    !filter ||
    entry.version.manifest.capabilities.some(
      (capability) => !!capability.systemApp && filter.domains.includes(capability.systemApp)
    )
  );
}

export function AppStoreBrowseFilters({ params }: { params: URLSearchParams }) {
  const selected = params.get('section') === 'agent-apps' ? 'agent' : (params.get('purpose') ?? '');
  return (
    <nav className="app-store-browse-filters" aria-label={interfaceCopy('应用分类')}>
      {[{ key: '', label: '全部' }, { key: 'agent', label: '智能体' }, ...purposes].map((entry) => (
        <Link
          key={entry.key}
          aria-current={selected === entry.key ? 'page' : undefined}
          to={storeHref(params, {
            section: entry.key === 'agent' ? 'agent-apps' : null,
            purpose: entry.key || null,
            agentProvider: null,
            item: null,
            tab: null,
            status: null,
            view: null
          })}
        >
          {interfaceCopy(entry.label)}
        </Link>
      ))}
    </nav>
  );
}
