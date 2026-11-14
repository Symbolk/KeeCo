import type { ReactNode } from 'react';
import './CapabilityDetail.css';

export function CapabilityDetailHeader({
  logo,
  name,
  summary,
  publisher,
  actions
}: {
  logo: ReactNode;
  name: string;
  summary: string;
  publisher?: string;
  actions: ReactNode;
}) {
  return (
    <header className="capability-detail-header">
      <div className="capability-detail-identity">
        <span className="capability-detail-logo">{logo}</span>
        <div>
          <h1>{name}</h1>
          {publisher && <p className="capability-detail-publisher">{publisher}</p>}
          <p>{summary}</p>
        </div>
      </div>
      <div className="capability-detail-actions">{actions}</div>
    </header>
  );
}
