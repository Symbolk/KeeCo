import {
  Alert,
  Button,
  Card,
  Collapse,
  Empty,
  Input,
  Radio,
  Select,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd';
import { useMemo, useState } from 'react';
import type { MemoryPluginHealth, MemorySearchMode } from '@tlaic/shared/api';
import { useMemoryPluginSessions, useSearchMemories } from '@tlaic/shared/hooks';
import MemoryPluginFilesPanel from './MemoryPluginFilesPanel';

export default function MemoryPluginPanel({
  health,
  pluginId,
  onPluginIdChange
}: {
  health?: MemoryPluginHealth;
  pluginId?: string;
  onPluginIdChange: (id: string) => void;
}) {
  const plugins = health?.connections ?? health?.plugins ?? [];
  const selected =
    plugins.find((plugin) => plugin.id === pluginId) ??
    plugins.find((plugin) => plugin.status === 'online') ??
    plugins[0];
  const online = selected?.status === 'online';
  const sessions = useMemoryPluginSessions(selected?.id, {
    enabled: Boolean(selected?.id && online)
  });
  const search = useSearchMemories();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<MemorySearchMode>('find');
  const alert = useMemo(() => pluginAlert(health), [health]);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {(health?.cordisPlugins ?? []).length ? (
        <Card title="Cordis 记忆插件" size="small">
          {(health?.cordisPlugins ?? []).map((plugin) => (
            <Space key={plugin.id} style={{ display: 'flex' }}>
              <Typography.Text>{plugin.name}</Typography.Text>
              <Tag>{plugin.availability === 'ready' ? '已装载' : '未装载'}</Tag>
            </Space>
          ))}
        </Card>
      ) : null}
      <Alert type={alert.type} showIcon message={alert.message} description={alert.description} />
      {plugins.length > 0 && (
        <Select
          value={selected?.id}
          style={{ minWidth: 220 }}
          options={plugins.map((plugin) => ({
            value: plugin.id,
            label: `${plugin.name || plugin.id} · ${plugin.status === 'online' ? '在线' : '不可用'}`
          }))}
          onChange={onPluginIdChange}
        />
      )}
      <MemoryPluginFilesPanel pluginId={selected?.id} enabled={Boolean(selected && online)} />
      <Collapse
        items={[
          {
            key: 'sessions',
            label: (
              <Space>
                <span>Sessions 辅助视图</span>
                <Tag>{sessions.data?.sessions.length ?? 0}</Tag>
              </Space>
            ),
            children: !selected ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未配置记忆连接" />
            ) : !online ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="所选连接当前不可用" />
            ) : sessions.isLoading ? (
              <Spin />
            ) : sessions.data?.sessions.length ? (
              <Space direction="vertical">
                {sessions.data.sessions.map((session, index) => (
                  <Typography.Text code key={session.id ?? session.sessionId ?? index}>
                    {session.id ?? session.sessionId ?? JSON.stringify(session)}
                  </Typography.Text>
                ))}
              </Space>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无连接 Session" />
            )
          }
        ]}
      />
      <Card title="试召回">
        <Space direction="vertical" style={{ width: '100%' }}>
          <Radio.Group
            className="tm-option-switch"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            <Radio.Button value="find">find 精确查找</Radio.Button>
            <Radio.Button value="recall">recall 上下文召回</Radio.Button>
          </Radio.Group>
          <Input.Search
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入要查找或召回的内容"
            enterButton={
              <Button type="primary" disabled={!online || !query.trim()} loading={search.isPending}>
                试用
              </Button>
            }
            onSearch={() => {
              if (query.trim() && selected?.id) {
                search.mutate({ query: query.trim(), mode, pluginId: selected.id });
              }
            }}
          />
          {search.data && (
            <pre
              style={{
                maxHeight: 360,
                overflow: 'auto',
                padding: 12,
                borderRadius: 8,
                background: '#f6f8fa',
                whiteSpace: 'pre-wrap'
              }}
            >
              {JSON.stringify(search.data, null, 2)}
            </pre>
          )}
        </Space>
      </Card>
    </Space>
  );
}

function pluginAlert(health?: MemoryPluginHealth): {
  type: 'info' | 'success' | 'warning';
  message: string;
  description: string;
} {
  const plugins = health?.connections ?? health?.plugins ?? [];
  if (!plugins.length || health?.status === 'none') {
    return {
      type: 'info',
      message: '暂无记忆连接',
      description: '导入、时间轴和图谱仍可使用。配置记忆服务连接后才能推送和召回。'
    };
  }
  const online = plugins.filter((plugin) => plugin.status === 'online').length;
  if (online === plugins.length) {
    return {
      type: 'success',
      message: `${online} 个记忆连接在线`,
      description: '可选择其中一个连接查看 Session、试召回或推送记忆。'
    };
  }
  if (online > 0) {
    return {
      type: 'warning',
      message: `${online} / ${plugins.length} 个记忆连接在线`,
      description: '仅在线连接可用于推送和召回，离线连接不会阻止本地浏览。'
    };
  }
  return {
    type: 'warning',
    message: '已配置的记忆连接当前不可用',
    description: plugins
      .map((plugin) => plugin.error || `${plugin.name || plugin.id} 离线`)
      .join('；')
  };
}
