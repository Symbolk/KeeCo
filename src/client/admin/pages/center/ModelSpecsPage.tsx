import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ContentState } from '@keeco/components/basic/ContentState';
import type { ModelSource, ModelSpecView, UpsertModelSpecRequest } from '@keeco/shared/api';
import {
  useCommunityModelHub,
  type CommunityModelAsset
} from '@keeco/shared/hooks/useCommunityModelHub';
import { ProPageContainer } from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import {
  Alert,
  Button,
  Drawer,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography
} from '@keeco/components/basic';
import { useMemo, useState } from 'react';

import './PlatformResources.css';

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

export function filterModelSpecs<T extends ModelSpecView>(
  items: T[],
  filters: ModelSpecFilters
): T[] {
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
  const [selection, setSelection] = useState<string>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const selected = hub.data?.catalog.models.find((m) => m.id === selection);
  const change = (next: ModelSpecFilters) => {
    setFilters(next);
    setPage(1);
  };
  if (!hub.data)
    return (
      <ContentState
        layout="fill"
        busy={hub.isFetching}
        title={
          hub.isFetching
            ? '正在加载模型目录'
            : hub.error
              ? '模型目录加载失败'
              : '当前环境未提供模型目录'
        }
        actions={hub.error && <Button onClick={() => void hub.refetch()}>重试</Button>}
      />
    );
  const meta = hub.data.meta;
  return (
    <ProPageContainer surface="admin">
      <div className="keeco-resource-stack">
        {(meta.state === 'stale' || hub.error) && (
          <Alert showIcon type="warning" title="社区目录暂时不可用，正在显示最近成功的目录" />
        )}
        <div className="keeco-resource-toolbar">
          <Space wrap>
            <UnifiedSearchInput
              aria-label="搜索模型资产"
              placeholder="搜索模型、厂商或能力"
              allowClear
              value={filters.keyword}
              onChange={(keyword) => change({ ...filters, keyword })}
            />
            <Select
              aria-label="生命周期"
              value={filters.status}
              options={[{ label: '全部生命周期', value: 'all' }, ...statusOptions]}
              onChange={(status) => change({ ...filters, status })}
            />
            <Select
              aria-label="开放方式"
              value={filters.modelSource}
              options={[{ label: '全部开放方式', value: 'all' }, ...modelSourceOptions]}
              onChange={(modelSource) => change({ ...filters, modelSource })}
            />
            <Button type="text" onClick={() => change(initialFilters)}>
              重置
            </Button>
          </Space>
          <Space>
            <SourceLink url={meta.publicUrl}>前往 Model Hub ↗</SourceLink>
            <Button loading={hub.isFetching} onClick={() => void hub.refetch()}>
              刷新
            </Button>
          </Space>
        </div>
        <div className="keeco-resource-toolbar">
          <strong>标准模型资产 · {rows.length}</strong>
          <Typography.Text type="secondary">目录检查于 {dateText(meta.checkedAt)}</Typography.Text>
        </div>
        <Table<CommunityModelAsset>
          rowKey="id"
          dataSource={rows}
          scroll={{ x: 900 }}
          locale={{
            emptyText: hub.data.catalog.models.length ? '没有符合条件的模型' : '目录暂无模型'
          }}
          pagination={{
            current: page,
            pageSize,
            showSizeChanger: true,
            onChange: (next, size) => {
              setPage(next);
              setPageSize(size);
            }
          }}
          columns={[
            {
              title: '模型',
              render: (_, m) => (
                <Space orientation="vertical" size={0}>
                  <Button inline color="primary" onClick={() => setSelection(m.id)}>
                    {m.displayName || m.officialName || m.id}
                  </Button>
                  <Typography.Text type="secondary">{m.id}</Typography.Text>
                </Space>
              )
            },
            {
              title: '发布方 / 开放方式',
              render: (_, m) => (
                <Space orientation="vertical" size={0}>
                  {m.publisher || '未公布'}
                  <Typography.Text type="secondary">{sourceLabel(m.modelSource)}</Typography.Text>
                </Space>
              )
            },
            {
              title: '能力',
              render: (_, m) => (
                <Space wrap>
                  {m.modelFeatures.slice(0, 2).map((f) => (
                    <Tag key={f}>{f}</Tag>
                  ))}
                  {m.modelFeatures.length > 2 && (
                    <Button
                      inline
                      color="primary"
                      aria-label={`查看 ${m.displayName || m.id} 全部能力`}
                      onClick={() => setSelection(m.id)}
                    >
                      +{m.modelFeatures.length - 2}
                    </Button>
                  )}
                  {!m.modelFeatures.length && '未公布'}
                </Space>
              )
            },
            { title: '上下文', dataIndex: 'contextWindow', render: formatOfficialTokenLimit },
            { title: '最大输出', dataIndex: 'maxOutputTokens', render: formatOfficialTokenLimit },
            { title: '生命周期', dataIndex: 'status', render: statusLabel },
            {
              title: '资料',
              render: (_, m) => (
                <SourceLink url={communityLink(meta.publicUrl, m.id)}>在社区查看 ↗</SourceLink>
              )
            }
          ]}
        />
        {selected && (
          <Drawer
            key={selected.id}
            open
            overlaySize="standard"
            title={selected.displayName || selected.id}
            onClose={() => setSelection(undefined)}
            footer={
              <div className="keeco-model-footer">
                <Typography.Text type="secondary">
                  目录核验于 {dateText(meta.checkedAt)}
                </Typography.Text>
                <Space wrap>
                  <SourceLink url={selected.openDocUrl}>官方文档 ↗</SourceLink>
                  <SourceLink url={communityLink(meta.publicUrl, selected.id)}>
                    社区资料 ↗
                  </SourceLink>
                </Space>
              </div>
            }
          >
            <div className="keeco-model-identity">
              <Typography.Text copyable>{selected.id}</Typography.Text>
              <Tag>{statusLabel(selected.status)}</Tag>
            </div>
            <Tabs
              items={[
                {
                  key: 'spec',
                  label: '规格与能力',
                  children: (
                    <div className="keeco-resource-stack">
                      <dl className="keeco-model-facts">
                        {[
                          ['发布方', selected.publisher],
                          ['官方名称', selected.officialName],
                          ['基础模型', selected.baseModelName],
                          ['开放方式', sourceLabel(selected.modelSource)],
                          ['发布日期', selected.releaseDate],
                          ['模型类型', selected.modelTypes.join('、')],
                          ['模态', selected.modalities.join('、')],
                          ['能力', selected.modelFeatures.join('、')],
                          ['上下文（Token）', formatOfficialTokenLimit(selected.contextWindow)],
                          ['最大输出（Token）', formatOfficialTokenLimit(selected.maxOutputTokens)]
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt>{label}</dt>
                            <dd>{value || '未公布'}</dd>
                          </div>
                        ))}
                      </dl>
                      <Typography.Text type="secondary">
                        目录规格仅供参考，实际可用能力取决于供应商配置。
                      </Typography.Text>
                    </div>
                  )
                },
                {
                  key: 'prices',
                  label: '价格与来源',
                  children: (
                    <div className="keeco-resource-stack">
                      <strong>公开参考价格</strong>
                      <Typography.Text type="secondary">
                        公开参考价格，实际费用以结算记录为准。
                      </Typography.Text>
                      <ReferencePrices prices={selected.officialPrices ?? []} />
                      {selected.pricingNote && (
                        <Typography.Text>{selected.pricingNote}</Typography.Text>
                      )}
                      <strong>资料来源</strong>
                      {!selected.sources?.length && <Typography.Text>暂无资料来源</Typography.Text>}
                      {selected.sources?.map((src, i) => (
                        <div className="keeco-model-source" key={i}>
                          <SourceLink url={src.url}>{safeUrl(src.url)?.hostname} ↗</SourceLink>
                          <Typography.Text type="secondary">{src.url}</Typography.Text>
                          <Typography.Text type="secondary">
                            核验时间 · {dateText(src.checkedAt)}
                          </Typography.Text>
                        </div>
                      ))}
                    </div>
                  )
                }
              ]}
            />
          </Drawer>
        )}
      </div>
    </ProPageContainer>
  );
}
type ReferencePrice = CommunityModelAsset['officialPrices'][number];

export function ReferencePrices({ prices }: { prices: ReferencePrice[] }) {
  if (!prices.length) return <Typography.Text>暂无公开价格</Typography.Text>;
  const groups = new Map<string, ReferencePrice[]>();
  for (const price of prices) {
    const key = JSON.stringify([
      price.modelVersion,
      price.region,
      price.conditions,
      price.effectiveFrom,
      price.effectiveTo,
      price.sourceUrl,
      price.checkedAt
    ]);
    const group = groups.get(key);
    if (group) group.push(price);
    else groups.set(key, [price]);
  }
  return Array.from(groups, ([key, rows]) => {
    const first = rows[0]!;
    return (
      <section key={key} className="keeco-resource-stack">
        <span>
          模型版本 · {first.modelVersion || '未公布'} · 地区 · {first.region || '未公布'}
        </span>
        <table className="keeco-model-prices" aria-label="公开参考价格">
          <thead>
            <tr>
              <th>计费项</th>
              <th>金额</th>
              <th>单位</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((price, index) => (
              <tr key={index}>
                <td>{priceDimensions[price.dimension] ?? price.dimension}</td>
                <td>
                  {price.currency} {price.amount}
                </td>
                <td>
                  每 {price.unitQuantity.toLocaleString(interfaceLocale())}{' '}
                  {priceUnits[price.unit] ?? price.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="keeco-model-facts">
          <div>
            <dt>适用条件</dt>
            <dd>{first.conditions || '未公布'}</dd>
          </div>
          <div>
            <dt>生效日期</dt>
            <dd>{first.effectiveFrom || '未公布'}</dd>
          </div>
          <div>
            <dt>截止日期</dt>
            <dd>{first.effectiveTo || '未公布'}</dd>
          </div>
          <div>
            <dt>价格来源</dt>
            <dd>
              <SourceLink url={first.sourceUrl}>{first.sourceUrl} ↗</SourceLink>
            </dd>
          </div>
          <div>
            <dt>核验时间</dt>
            <dd>{dateText(first.checkedAt)}</dd>
          </div>
        </dl>
      </section>
    );
  });
}

const priceDimensions: Record<string, string> = {
  input: '输入',
  output: '输出',
  cache_read: '缓存读取',
  cache_write: '缓存写入',
  image: '图像',
  audio: '音频',
  request: '请求'
};
const priceUnits: Record<string, string> = {
  tokens: 'Token',
  images: '张',
  seconds: '秒',
  requests: '次'
};
const sourceLabel = (value: string) =>
  modelSourceOptions.find((s) => s.value === value)?.label ?? '未知';
const statusLabel = (value: string) =>
  statusOptions.find((s) => s.value === value)?.label ?? '未知';
function dateText(value?: string | null) {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(interfaceLocale())
    : '未公布';
}
function safeUrl(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}
function communityLink(base: string, id: string) {
  const url = safeUrl(base);
  if (!url) return '';
  url.searchParams.set('model', id);
  return url.href;
}
function SourceLink({ url, children }: { url: string; children: React.ReactNode }) {
  const href = safeUrl(url)?.href;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <span>未公布</span>
  );
}
function cleanValues<T extends string>(values: T[]): T[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean) as T[]));
}
