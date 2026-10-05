import { Empty, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import type { MemoryItem } from '@tlaic/shared/api';

export default function MemorySessionsPanel({
  items,
  selectedId,
  onSelect
}: {
  items: MemoryItem[];
  selectedId?: string;
  onSelect: (item: MemoryItem) => void;
}) {
  const sessions = items
    .filter((item) => item.kind === 'session')
    .sort((left, right) => (right.occurredAt ?? '').localeCompare(left.occurredAt ?? ''));
  const trajectories = items
    .filter((item) => item.kind === 'trajectory')
    .sort((left, right) => (right.occurredAt ?? '').localeCompare(left.occurredAt ?? ''));

  if (!sessions.length && !trajectories.length) {
    return (
      <Empty description="暂无 Session / 轨迹。请导入 OpenClaw 导出目录，或加载包含会话附件的示例。" />
    );
  }

  return (
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <section>
        <Typography.Title level={5}>Session（{sessions.length}）</Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
          只展示可见消息正文，不拆进时间轴，也不会推送到记忆连接。
        </Typography.Paragraph>
        {sessions.length ? (
          sessions.map((item) => (
            <AuxCard
              key={item.id}
              item={item}
              active={item.id === selectedId}
              onSelect={onSelect}
            />
          ))
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可显示的 Session" />
        )}
      </section>
      <section>
        <Typography.Title level={5}>轨迹（{trajectories.length}）</Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
          仅汇总事件类型与时间范围，完整运行流水账不入库、不推送。
        </Typography.Paragraph>
        {trajectories.length ? (
          trajectories.map((item) => (
            <AuxCard
              key={item.id}
              item={item}
              active={item.id === selectedId}
              onSelect={onSelect}
            />
          ))
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可显示的轨迹摘要" />
        )}
      </section>
    </Space>
  );
}

function AuxCard({
  item,
  active,
  onSelect
}: {
  item: MemoryItem;
  active: boolean;
  onSelect: (item: MemoryItem) => void;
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
      <Space wrap>
        {item.occurredAt && (
          <Typography.Text type="secondary">
            {dayjs(item.occurredAt).format('YYYY-MM-DD HH:mm')}
          </Typography.Text>
        )}
        <Typography.Text strong>{item.title}</Typography.Text>
        <Tag color={item.kind === 'session' ? 'geekblue' : 'purple'}>{item.kind}</Tag>
        {item.sessionId && <Tag>{item.sessionId.slice(0, 8)}</Tag>}
      </Space>
      <Typography.Paragraph ellipsis={{ rows: 2 }} style={{ margin: '6px 0 0' }}>
        {item.summary}
      </Typography.Paragraph>
    </div>
  );
}
