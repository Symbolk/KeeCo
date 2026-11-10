import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@keeco/components/basic';
import type { AppStoreManifest } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const copy = (value: string) => interfaceCopy(value);

/** Inert, version-bound publishing content. Operations and permissions stay with their owners. */
export function AppStoreDetailOverview({
  manifest,
  versionLabel,
  capabilities
}: {
  manifest: AppStoreManifest;
  versionLabel: string;
  capabilities: ReactNode;
}) {
  const presentation = manifest.presentation;
  const [expanded, setExpanded] = useState(false);
  const expandButton = useRef<HTMLButtonElement>(null);
  const body = presentation?.body;
  const long = !!body && body.length > 800;
  const visibleBody = long && !expanded ? `${body.slice(0, 800)}…` : body;
  return (
    <div className="app-store-overview">
      {visibleBody && (
        <section className="app-store-section app-store-body" aria-label={copy('功能介绍')}>
          <div>
            {visibleBody.split(/\n\s*\n/).map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
          {long && (
            <Button
              ref={expandButton}
              type="text"
              aria-expanded={expanded}
              onClick={() => {
                setExpanded(!expanded);
                if (expanded)
                  requestAnimationFrame(() =>
                    expandButton.current?.scrollIntoView?.({ block: 'nearest' })
                  );
              }}
            >
              {copy(expanded ? '收起正文' : '展开正文')}
            </Button>
          )}
        </section>
      )}
      {capabilities && (
        <section className="app-store-section" aria-label={copy('主要功能')}>
          <h2>{copy('主要功能')}</h2>
          {capabilities}
        </section>
      )}
      {presentation?.releaseNotes && (
        <section className="app-store-section app-store-body">
          <h2>{copy('更新内容')}</h2>
          <p className="app-store-release-label">{versionLabel}</p>
          {presentation.releaseNotes.split(/\n\s*\n/).map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </section>
      )}
      {!!presentation?.support?.length && (
        <section className="app-store-section">
          <h2>{copy('支持')}</h2>
          <ul>
            {presentation.support.map((link) => (
              <li key={link.url}>
                <a href={link.url} target="_blank" rel="noopener noreferrer">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
