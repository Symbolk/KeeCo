import { Search, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import './CatalogBrowseControls.css';

export interface CatalogBrowseOption<Value extends string = string> {
  value: Value;
  label: string;
  icon?: LucideIcon;
}

export function CatalogBrowseControls<Value extends string>({
  searchLabel,
  searchPlaceholder,
  searchValue,
  onSearchChange,
  filterLabel,
  options,
  value,
  onFilterChange,
  searchActions
}: {
  searchLabel: string;
  searchPlaceholder: string;
  searchValue: string;
  onSearchChange: (value: string) => void;
  filterLabel: string;
  options: readonly CatalogBrowseOption<Value>[];
  value: Value;
  onFilterChange: (value: Value) => void;
  searchActions?: ReactNode;
}) {
  return (
    <div className="catalog-browse-controls">
      <div className="catalog-browse-controls__search-row">
        <label className="catalog-browse-controls__search">
          <Search size={17} strokeWidth={1.8} aria-hidden="true" />
          <input
            type="search"
            aria-label={searchLabel}
            placeholder={searchPlaceholder}
            value={searchValue}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </label>
        {searchActions ? (
          <div className="catalog-browse-controls__actions">{searchActions}</div>
        ) : null}
      </div>
      <div className="catalog-browse-controls__filter-row">
        <div
          className="catalog-browse-controls__filters tm-option-switch"
          role="listbox"
          aria-label={filterLabel}
          aria-orientation="horizontal"
        >
          {options.map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={value === option.value}
                onClick={() => onFilterChange(option.value)}
              >
                {Icon ? <Icon size={14} strokeWidth={1.75} aria-hidden="true" /> : null}
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
