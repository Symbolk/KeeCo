import { useState, type ReactNode } from 'react';
import type { AppStoreDetail } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import agendaCover from '../assets/app-store/agenda.webp';
import meetingCover from '../assets/app-store/meeting.webp';

import { appStoreBrowseCategory } from './appStorePresentation';

const copy = (value: string) => interfaceCopy(value);
const covers: Record<string, string> = { agenda: agendaCover, meeting: meetingCover };
const groups = [
  { title: '沟通与事项', domains: ['sessions', 'todos', 'notifications'] },
  { title: '创作与资料', domains: ['documents', 'files', 'data', 'whiteboard'] },
  { title: '开发与协作', domains: ['projects', 'directory'] }
];

function nativeDomain(entry: AppStoreDetail) {
  return appStoreBrowseCategory(entry) === 'builtin-app'
    ? entry.version.manifest.capabilities.find((capability) => capability.role === 'native')
        ?.systemApp
    : undefined;
}

export interface AppStoreCover {
  url: string;
  onError: () => void;
}

/** Product artwork only: catalog availability, versions and actions remain with the caller. */
export function AppStoreCatalogSections({
  items,
  discovery,
  renderItem
}: {
  items: AppStoreDetail[];
  discovery: boolean;
  renderItem: (entry: AppStoreDetail, cover?: AppStoreCover) => ReactNode;
}) {
  const [failedCovers, setFailedCovers] = useState<Set<string>>(() => new Set());
  const featuredDomains = new Set<string>();
  const featured = discovery
    ? items.filter((entry) => {
        const domain = nativeDomain(entry);
        if (!domain || !covers[domain] || failedCovers.has(domain) || featuredDomains.has(domain))
          return false;
        featuredDomains.add(domain);
        return true;
      })
    : [];
  const remaining = items.filter((entry) => !featured.includes(entry));
  const shelves = groups.map((group) => ({
    title: group.title,
    items: remaining.filter((entry) => group.domains.includes(nativeDomain(entry) ?? ''))
  }));
  const grouped = new Set(shelves.flatMap((shelf) => shelf.items));
  shelves.push({ title: '更多应用', items: remaining.filter((entry) => !grouped.has(entry)) });
  if (!discovery)
    return <div className="app-store-compact-grid">{items.map((entry) => renderItem(entry))}</div>;
  return (
    <>
      {featured.length > 0 && (
        <section className="app-store-shelf" aria-label={copy('精选应用')}>
          <header className="app-store-shelf-heading">
            <h2>{copy('精选应用')}</h2>
          </header>
          <div className="app-store-featured-grid">
            {featured.map((entry) => {
              const domain = nativeDomain(entry)!;
              return renderItem(entry, {
                url: covers[domain]!,
                onError: () => setFailedCovers((previous) => new Set([...previous, domain]))
              });
            })}
          </div>
        </section>
      )}
      {shelves
        .filter((shelf) => shelf.items.length)
        .map((shelf) => (
          <section className="app-store-shelf" aria-label={copy(shelf.title)} key={shelf.title}>
            <header className="app-store-shelf-heading">
              <h2>{copy(shelf.title)}</h2>
            </header>
            <div className="app-store-compact-grid">
              {shelf.items.map((entry) => renderItem(entry))}
            </div>
          </section>
        ))}
    </>
  );
}
