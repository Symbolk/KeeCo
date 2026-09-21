import { Checkbox, Empty, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import type { MemoryItem } from '@tlaic/shared/api';

interface MemoryTimelineProps {
  items: MemoryItem[];
  selectedId?: string;
  checkedIds: Set<string>;
  onSelect: (item: MemoryItem) => void;
  onCheck: (id: string, checked: boolean) => void;
}

export default function MemoryTimeline({
  items,
  selectedId,
  checkedIds,
  onSelect,
  onCheck
}: MemoryTimelineProps) {
  const resident = items.filter((item) => !item.occurredAt);
  const dated = items.filter((item) => item.occurredAt);
  const groups = new Map<string, MemoryItem[]>();
  dated
    .sort((left, right) => (right.occurredAt ?? '').localeCompare(left.occurredAt ?? ''))
    .forEach((item) => {
      const day = dayjs(item.occurredAt).format('YYYY 年 MM 月 DD 日');
      groups.set(day, [...(groups.get(day) ?? []), item]);
    });

  if (!items.length) return <Empty description="暂无记忆，请导入文件或加载样本" />;
  return (
    <div aria-label="记忆时间轴">
      {resident.length > 0 && (
        <section>
          <Typography.Title level={5}>常驻</Typography.Title>
          {resident.map((item) => (
            <MemoryCard
              key={item.id}
              item={item}
              active={item.id === selectedId}
              checked={checkedIds.has(item.id)}
              onSelect={onSelect}
              onCheck={onCheck}
            />
          ))}
        </section>
      )}
      {[...groups].map(([day, group]) => (
        <section key={day}>
          <Typography.Title level={5} style={{ marginTop: 20 }}>
            {day}
          </Typography.Title>
          {group.map((item) => (
            <MemoryCard
              key={item.id}
              item={item}
              active={item.id === selectedId}
              checked={checkedIds.has(item.id)}
              onSelect={onSelect}
              onCheck={onCheck}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function MemoryCard({
  item,
  active,
  checked,
  onSelect,
  onCheck
}: {
  item: MemoryItem;
  active: boolean;
  checked: boolean;
  onSelect: (item: MemoryItem) => void;
  onCheck: (id: string, checked: boolean) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(event) => event.key === 'Enter' && onSelect(item)}
      style={{
        padding: 12,
        marginBottom: 10,
        borderRadius: 10,
        cursor: 'pointer',
        border: `1px solid ${active ? '#1677ff' : '#e5e7eb'}`,
        background: active ? '#e6f4ff' : '#fff'
      }}
    >
      <Space align="start">
        <Checkbox
          aria-label={`选择 ${item.title}`}
          checked={checked}
          disabled={item.kind !== 'memory'}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => onCheck(item.id, event.target.checked)}
        />
        <div>
          <Space wrap>
            {item.occurredAt && (
              <Typography.Text type="secondary">
                {dayjs(item.occurredAt).format('HH:mm')}
              </Typography.Text>
            )}
            <Typography.Text strong>{item.title}</Typography.Text>
            <Tag color="blue">{item.source}</Tag>
            <Tag>{item.kind}</Tag>
            {item.pluginStatus !== 'none' && (
              <Tag color={item.pluginStatus === 'synced' ? 'green' : 'orange'}>
                {item.pluginStatus === 'synced'
                  ? '已同步'
                  : item.pluginStatus === 'error'
                    ? '同步失败'
                    : '处理中／待核对'}
              </Tag>
            )}
          </Space>
          <Typography.Paragraph ellipsis={{ rows: 2 }} style={{ margin: '6px 0 0' }}>
            {item.summary}
          </Typography.Paragraph>
        </div>
      </Space>
    </div>
  );
}
