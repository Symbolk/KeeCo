import { LayoutGrid, List } from 'lucide-react';
import './CatalogViewControls.css';

export type CatalogLayout = 'list' | 'grid';

export function CatalogViewControls<Sort extends string>({
  label,
  sort,
  sortOptions,
  onSortChange,
  layout,
  onLayoutChange
}: {
  label: string;
  sort: Sort;
  sortOptions: readonly { value: Sort; label: string }[];
  onSortChange: (sort: Sort) => void;
  layout: CatalogLayout;
  onLayoutChange: (layout: CatalogLayout) => void;
}) {
  return (
    <div className="catalog-view-controls">
      <select
        aria-label={`${label}排序`}
        value={sort}
        onChange={(event) => onSortChange(event.target.value as Sort)}
      >
        {sortOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <div
        role="group"
        aria-label={`${label}展示方式`}
        className="catalog-view-controls__layout tm-option-switch"
      >
        {(['list', 'grid'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-label={value === 'list' ? '列表' : '网格'}
            aria-pressed={layout === value}
            onClick={() => onLayoutChange(value)}
          >
            {value === 'list' ? (
              <List size={17} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <LayoutGrid size={17} strokeWidth={1.8} aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
