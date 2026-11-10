import { Button as TextButton } from './Controls';
import { type LucideIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import './CatalogBrowseControls.css';
import { UnifiedSearchInput } from './UnifiedSearchInput';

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
  searchActions,
  searchInputRef,
  presentation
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
  searchInputRef?: Ref<HTMLInputElement>;
  presentation?: 'compact';
}) {
  return (
    <div className="catalog-browse-controls" data-presentation={presentation}>
      <div className="catalog-browse-controls__toolbar">
        <div
          className="catalog-browse-controls__filters tm-option-switch"
          role="listbox"
          aria-label={filterLabel}
          aria-orientation="horizontal"
        >
          {options.map((option) => {
            const Icon = option.icon;
            return (
              <TextButton
                autoInsertSpace={false}
                key={option.value}
                htmlType="button"
                role="option"
                aria-selected={value === option.value}
                onClick={() => onFilterChange(option.value)}
                type="text"
              >
                {Icon ? <Icon size={14} strokeWidth={1.75} aria-hidden="true" /> : null}
                <span>{option.label}</span>
              </TextButton>
            );
          })}
        </div>
        {searchActions ? (
          <div className="catalog-browse-controls__actions">{searchActions}</div>
        ) : null}
      </div>
      <UnifiedSearchInput
        className="catalog-browse-controls__search"
        inputRef={searchInputRef}
        type="search"
        aria-label={searchLabel}
        placeholder={searchPlaceholder}
        value={searchValue}
        onChange={onSearchChange}
      />
    </div>
  );
}
