import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ContentState } from '@keeco/components/basic/ContentState';
import type { ModelSource, ModelSpecView, UpsertModelSpecRequest } from '@keeco/shared/api';
import { useCommunityModelHub } from '@keeco/shared/hooks/useCommunityModelHub';
import { ProPageContainer } from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Alert, Button, Select, Space, Table, Tag, Typography } from '@keeco/components/basic';
import { useMemo, useState } from 'react';

interface ModelSpecFilters {
  keyword: string;
  status: ModelSpecView['status'] | 'all';
  modelSource: ModelSource | 'all';
}

const initialFilters: ModelSpecFilters = {
  keyword: '',
  status: 'all',
  modelSource: 'all'
};

const statusOptions = [
  { label: '稳定', value: 'stable' },
  { label: '预览', value: 'preview' },
  { label: '已弃用', value: 'deprecated' }
];

const modelSourceOptions = [
  { label: '开源', value: 'open' },
  { label: '闭源', value: 'closed' },
  { label: '未知', value: 'unknown' }
];

export function buildModelSpecPayload(
  values: UpsertModelSpecRequest | ModelSpecView
): UpsertModelSpecRequest {
  return {
    id: values.id.trim(),
    vendor: values.vendor.trim(),
    publisher: values.publisher.trim(),
    officialName: values.officialName.trim(),
    baseModelName: values.baseModelName.trim(),
    modelTypes: cleanValues(values.modelTypes),
    modelFeatures: cleanValues(values.modelFeatures),
    protocolCapabilities: values.protocolCapabilities ?? {},
    modalities: cleanValues(values.modalities),
    contextWindow: values.contextWindow,
    maxOutputTokens: values.maxOutputTokens,
    modelSource: values.modelSource,
    description: values.description.trim(),
    openDocUrl: values.openDocUrl.trim(),
    releaseDate: values.releaseDate?.trim() || null,
    status: values.status
  };
}

export function filterModelSpecs(
  items: ModelSpecView[],
  filters: ModelSpecFilters
): ModelSpecView[] {
  const keyword = filters.keyword.trim().toLocaleLowerCase();
  return items.filter((item) => {
    if (filters.status !== 'all' && item.status !== filters.status) return false;
    if (filters.modelSource !== 'all' && item.modelSource !== filters.modelSource) return false;
    if (!keyword) return true;
    const searchable = [
      item.id,
      item.vendor,
      item.publisher,
      item.officialName,
      item.baseModelName,
      item.description,
      item.openDocUrl,
      ...item.modelTypes,
      ...item.modelFeatures,
      ...item.modalities
    ]
      .join(' ')
      .toLocaleLowerCase();
    return searchable.includes(keyword);
  });
}

export function formatOfficialTokenLimit(value: number): string {
  return value > 0 ? value.toLocaleString(interfaceLocale()) : '未公布';
}

export default function ModelSpecsPage() {
  const hub = useCommunityModelHub();
  const [filters, setFilters] = useState<ModelSpecFilters>(initialFilters);
  const rows = useMemo(
    () => filterModelSpecs(hub.data?.catalog.models ?? [], filters),
    [hub.data, filters]
  );
  if (!hub.data)
    return (
      <ContentState
        layout="fill"
        busy={!hub.error}
        tone={hub.error ? 'error' : 'neutral'}
        title={hub.error ? '模型目录加载失败' : '正在加载模型目录'}
        description={
          hub.error ? '请检查社区连接后重试，已配置模型的调用不受目录查询影响。' : undefined
        }
        actions={
          hub.error ? (
            <Button type="text" onClick={() => void hub.refetch()}>
              重试
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <ProPageContainer
      surface="admin"
      title="统一模型资产"
      extra={
        hub.data && (
          <Button type="text" href={hub.data.meta.publicUrl} target="_blank" rel="noreferrer">
            前往 Model Hub ↗
          </Button>
        )
      }
    >
      <Space orientation="vertical" size={20} style={{ width: '100%' }}>
        {hub.data?.meta.state === 'stale' && (
          <Alert type="warning" showIcon title="社区暂时不可用，正在使用最近成功的模型目录" />
        )}
        {hub.error && (
          <Alert
            type="error"
            title="模型目录加载失败"
            description="请检查社区连接后重试，已配置模型的调用不受目录查询影响。"
            action={
              <Button type="text" onClick={() => void hub.refetch()}>
                重试
              </Button>
            }
          />
        )}
        <Space wrap>
          <UnifiedSearchInput
            aria-label="搜索模型资产"
            placeholder="搜索模型、厂商或能力"
            allowClear
            value={filters.keyword}
            onChange={(value) => setFilters({ ...filters, keyword: value })}
            style={{ width: 280 }}
          />
          <Select
            aria-label="生命周期"
            value={filters.status}
            style={{ width: 130 }}
            options={[{ label: '全部状态', value: 'all' }, ...statusOptions]}
            onChange={(status) => setFilters({ ...filters, status })}
          />
          <Select
            aria-label="开放方式"
            value={filters.modelSource}
            style={{ width: 130 }}
            options={[{ label: '全部来源', value: 'all' }, ...modelSourceOptions]}
            onChange={(modelSource) => setFilters({ ...filters, modelSource })}
          />
          <Typography.Text type="secondary">{rows.length} 个标准资产</Typography.Text>
        </Space>
        <Table<ModelSpecView>
          rowKey="id"
          loading={hub.isLoading}
          dataSource={rows}
          scroll={{ x: 900 }}
          pagination={{ pageSize: 20, showSizeChanger: true }}
          columns={[
            {
              title: '模型',
              dataIndex: 'displayName',
              render: (_, model) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text strong>{model.displayName}</Typography.Text>
                  <Typography.Text type="secondary" copyable>
                    {model.id}
                  </Typography.Text>
                </Space>
              )
            },
            { title: '发布方', dataIndex: 'publisher' },
            {
              title: '能力',
              render: (_, model) => (
                <Space size={[3, 3]} wrap>
                  {model.modelFeatures.slice(0, 4).map((f) => (
                    <Tag key={f}>{f}</Tag>
                  ))}
                </Space>
              )
            },
            { title: '上下文', dataIndex: 'contextWindow', render: formatOfficialTokenLimit },
            { title: '最大输出', dataIndex: 'maxOutputTokens', render: formatOfficialTokenLimit },
            {
              title: '生命周期',
              dataIndex: 'status',
              render: (value) => statusOptions.find((s) => s.value === value)?.label ?? value
            },
            {
              title: '资料',
              render: (_, model) =>
                hub.data ? (
                  <a
                    href={hub.data.meta.publicUrl + '?model=' + encodeURIComponent(model.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    在社区查看 ↗
                  </a>
                ) : null
            }
          ]}
        />
      </Space>
    </ProPageContainer>
  );
}
function cleanValues<T extends string>(values: T[]): T[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean) as T[]));
}
