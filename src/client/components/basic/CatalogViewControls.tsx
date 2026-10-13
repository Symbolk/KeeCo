import { Select as AntSelect } from 'antd';
import { Button as TextButton } from './Controls';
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
      <AntSelect
        aria-label={`${label}排序`}
        value={String(sort)}
        onChange={(selectedValue) => onSortChange(selectedValue as Sort)}
        options={[
          ...sortOptions.map((option) => ({
            value: String(option.value),
            label: <>{option.label}</>
          }))
        ]}
      />
      <div
        role="group"
        aria-label={`${label}展示方式`}
        className="catalog-view-controls__layout tm-option-switch"
      >
        {(['list', 'grid'] as const).map((value) => (
          <TextButton
            autoInsertSpace={false}
            key={value}
            htmlType="button"
            aria-label={value === 'list' ? '列表' : '网格'}
            aria-pressed={layout === value}
            onClick={() => onLayoutChange(value)}
            type="text"
          >
            {value === 'list' ? (
              <List size={17} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <LayoutGrid size={17} strokeWidth={1.8} aria-hidden="true" />
            )}
          </TextButton>
        ))}
      </div>
    </div>
  );
}
