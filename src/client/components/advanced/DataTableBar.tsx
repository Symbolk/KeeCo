import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button, Space, Typography } from '@keeco/components/basic';
import type { ReactNode } from 'react';
import { TableActionGroup, type TableActionItem } from '../basic/ActionComponents';
import './DataTableBar.css';

export interface DataTableBarProps {
  title?: ReactNode;
  description?: ReactNode;
  total?: number;
  selectedCount?: number;
  selectedLabel?: ReactNode;
  onClearSelection?: () => void;
  actions?: TableActionItem[];
  batchActions?: TableActionItem[];
  extra?: ReactNode;
  className?: string;
}

export function DataTableBar({
  title,
  description,
  total,
  selectedCount = 0,
  selectedLabel,
  onClearSelection,
  actions = [],
  batchActions = [],
  extra,
  className
}: DataTableBarProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const hasSelection = selectedCount > 0;
  const hasHeading = title || description || typeof total === 'number';
  const hasActions = actions.length > 0 || extra;

  return (
    <div className={['tm-data-table-bar', className].filter(Boolean).join(' ')}>
      {hasHeading || hasActions ? (
        <div className="tm-data-table-bar-main">
          <div className="tm-data-table-bar-heading">
            {title ? <strong>{title}</strong> : null}
            {description ? <Typography.Text type="secondary">{description}</Typography.Text> : null}
            {typeof total === 'number' ? (
              <Typography.Text className="tm-data-table-bar-total" type="secondary">
                {interfaceCopy('共 ')}
                {total.toLocaleString(interfaceLocale())}
                {interfaceCopy(' 条')}
              </Typography.Text>
            ) : null}
          </div>
          {hasActions ? (
            <Space className="tm-data-table-bar-actions" size={8} wrap>
              {extra}
              {actions.length > 0 ? <TableActionGroup actions={actions} /> : null}
            </Space>
          ) : null}
        </div>
      ) : null}
      {hasSelection ? (
        <StatusNotice as="div" tone="info" className="tm-data-table-bar-selection" role="status">
          <span className="tm-data-table-bar-selection-count">
            {selectedLabel ??
              interfaceCopy('已选择 {{v0}} 项', {
                v0: selectedCount.toLocaleString(interfaceLocale())
              })}
          </span>
          {batchActions.length > 0 ? <TableActionGroup actions={batchActions} /> : null}
          {onClearSelection ? (
            <Button type="link" size="small" onClick={onClearSelection}>
              {interfaceCopy('清空选择')}
            </Button>
          ) : null}
        </StatusNotice>
      ) : null}
    </div>
  );
}
