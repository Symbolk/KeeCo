import { Link } from 'react-router-dom';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { storeHref } from './appStoreNavigation';

/** Preserve search context; changing a destination never changes an installation. */
export function AppStoreNavigation({
  params,
  active,
  onNavigate
}: {
  params: URLSearchParams;
  active: 'discover' | 'installed' | 'contribute';
  onNavigate?: (href: string) => void;
}) {
  const destinations = [
    {
      key: 'discover',
      label: '发现应用',
      values: { section: null, manage: null, status: null }
    },
    {
      key: 'installed',
      label: '我的应用',
      values: { section: 'installed', manage: null, category: 'all', status: null }
    },
    {
      key: 'contribute',
      label: '贡献中心',
      values: { manage: 'store' }
    }
  ] as const;
  return (
    <nav className="app-store-navigation" aria-label={interfaceCopy('应用商店导航')}>
      {destinations.map((destination) => (
        <Link
          key={destination.key}
          aria-current={active === destination.key ? 'page' : undefined}
          onClick={(event) => {
            if (
              !onNavigate ||
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            if (active !== destination.key) onNavigate(event.currentTarget.getAttribute('href')!);
          }}
          to={storeHref(params, {
            item: null,
            purpose: null,
            agentProvider: null,
            installation: null,
            tab: null,
            view: null,
            ...destination.values
          })}
        >
          {interfaceCopy(destination.label)}
        </Link>
      ))}
    </nav>
  );
}
