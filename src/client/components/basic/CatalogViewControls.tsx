import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
  onLayoutChange,
  allowLayoutChange = true
}: {
  label: string;
  sort: Sort;
  sortOptions: readonly { value: Sort; label: string }[];
  onSortChange: (sort: Sort) => void;
  layout: CatalogLayout;
  onLayoutChange: (layout: CatalogLayout) => void;
  allowLayoutChange?: boolean;
}) {
  useInterfaceLanguage();
  return (
    <div className="catalog-view-controls">
      <AntSelect
        aria-label={interfaceCopy('{{v0}}排序', { v0: label })}
        value={String(sort)}
        onChange={(selectedValue) => onSortChange(selectedValue as Sort)}
        options={[
          ...sortOptions.map((option) => ({
            value: String(option.value),
            label: <>{option.label}</>
          }))
        ]}
      />
      {allowLayoutChange && (
        <div
          role="group"
          aria-label={interfaceCopy('{{v0}}展示方式', { v0: label })}
          className="catalog-view-controls__layout tm-option-switch"
        >
          {(['list', 'grid'] as const).map((value) => (
            <TextButton
              autoInsertSpace={false}
              key={value}
              htmlType="button"
              aria-label={value === 'list' ? interfaceCopy('列表') : interfaceCopy('网格')}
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
      )}
    </div>
  );
}
