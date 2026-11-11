import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** A product presentation only; actions keep their own installation and authorization checks. */
export function AppStoreProductCard({
  name,
  summary,
  icon,
  href,
  tags,
  metadata,
  status,
  actions,
  itemKey,
  onOpen
}: {
  name: string;
  summary?: string;
  icon: ReactNode;
  href: string;
  tags?: ReactNode;
  metadata?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  itemKey?: string;
  onOpen?: () => void;
}) {
  return (
    <article className="app-store-product-card" aria-label={name}>
      <Link
        className="app-store-product-identity"
        to={href}
        data-store-item={itemKey}
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.key === ' ') {
            event.preventDefault();
            event.currentTarget.click();
          }
        }}
      >
        {icon}
        <span>
          <strong>{name}</strong>
          {metadata && <span className="app-store-product-metadata">{metadata}</span>}
        </span>
      </Link>
      {summary && <p className="app-store-product-summary">{summary}</p>}
      {tags}
      <div className="app-store-product-footer">
        <span className="app-store-product-state">{status}</span>
        <div className="app-store-product-actions">{actions}</div>
      </div>
    </article>
  );
}
