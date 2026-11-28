import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Check } from 'lucide-react';
import './catalogCards.css';

export interface CatalogCardItem {
  id: string;
  name: string;
  description?: string;
}

/**
 * Shared card grid for inline product catalogs (agents / plugins / skills)
 * inside composer popovers. Items are toggle buttons when `onSelect` is
 * provided and read-only list items otherwise.
 */
export function CatalogCardGrid({
  activeId,
  ariaLabel,
  emptyHint = '暂无可用条目',
  items,
  loading = false,
  onSelect,
  selectedIds
}: {
  /** Marks one item as the currently active entry (e.g. the open agent). */
  activeId?: string;
  ariaLabel: string;
  emptyHint?: string;
  items: CatalogCardItem[];
  loading?: boolean;
  onSelect?: (item: CatalogCardItem) => void;
  selectedIds?: string[];
}) {
  if (loading) {
    return <ContentState busy title={'正在加载…'} className="catalog-cards-empty" />;
  }
  if (items.length === 0) {
    return (
      <StatusNotice as="p" tone="neutral" className="catalog-cards-empty">
        {emptyHint}
      </StatusNotice>
    );
  }
  const interactive = Boolean(onSelect);
  return (
    <div aria-label={ariaLabel} className="catalog-card-grid" role={interactive ? 'group' : 'list'}>
      {items.map((item) => {
        const selected = selectedIds?.includes(item.id) ?? false;
        const active = item.id === activeId;
        const marked = selected || active;
        const className = [
          'catalog-card',
          interactive ? 'catalog-card-interactive' : '',
          selected ? 'catalog-card-selected' : '',
          active ? 'catalog-card-active' : ''
        ]
          .filter(Boolean)
          .join(' ');
        const content = (
          <>
            <span className="catalog-card-head">
              <strong>{item.name}</strong>
              {marked && <Check size={14} aria-hidden />}
            </span>
            {item.description?.trim() && <small>{item.description}</small>}
          </>
        );
        return interactive ? (
          <ControlButton
            aria-current={active || undefined}
            aria-pressed={selected}
            className={className}
            key={item.id}
            htmlType="button"
            onClick={() => onSelect?.(item)}
          >
            {content}
          </ControlButton>
        ) : (
          <div aria-label={item.name} className={className} key={item.id} role="listitem">
            {content}
          </div>
        );
      })}
    </div>
  );
}
