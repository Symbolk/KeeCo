import { Dropdown } from 'antd';
import { Check, ListFilter } from 'lucide-react';
import type { CollaborationHistoryGroupMode } from './collaborationHistoryGroups';

const GROUP_OPTIONS: Array<{ key: CollaborationHistoryGroupMode; label: string }> = [
  { key: 'time', label: '按时间分组' },
  { key: 'participation', label: '按参与分组' }
];

export function CollaborationHistoryGroupMenu({
  value,
  onChange,
  className
}: {
  value: CollaborationHistoryGroupMode;
  onChange: (mode: CollaborationHistoryGroupMode) => void;
  className?: string;
}) {
  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      menu={{
        selectable: true,
        selectedKeys: [value],
        items: GROUP_OPTIONS.map((option) => ({
          key: option.key,
          icon: value === option.key ? <Check size={14} aria-hidden /> : undefined,
          label: option.label
        })),
        onClick: ({ key }) => {
          if (key === 'time' || key === 'participation') onChange(key);
        }
      }}
    >
      <button type="button" className={className} aria-label="协作分组" aria-haspopup="menu">
        <ListFilter size={16} strokeWidth={1.75} aria-hidden />
      </button>
    </Dropdown>
  );
}
