import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/** Desktop facts stay visible; phones can reach the document before expanding provenance. */
export function MarketDetailMetadata({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  return (
    <section className={`market-detail-metadata${expanded ? ' is-expanded' : ''}`}>
      <button
        type="button"
        className="market-detail-metadata-toggle"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={() => setExpanded(!expanded)}
      >
        来源与版本
        <ChevronDown size={16} aria-hidden />
      </button>
      <div id={contentId} className="market-detail-metadata-content">
        {children}
      </div>
    </section>
  );
}
