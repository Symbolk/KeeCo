import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import {
  ChartCanvas as SharedChartCanvas,
  type EChartsCoreOption
} from '@keeco/components/advanced/ChartCanvas';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TreeRow } from '@keeco/components/basic/TreeRow';
import { ProCard, StatisticCard } from '@keeco/components/advanced/ProControls';
import {
  Alert,
  Button,
  Col,
  Collapse,
  Empty,
  Flex,
  Grid,
  Row,
  Space,
  Spin,
  Statistic,
  Steps,
  Tag,
  Tabs,
  Timeline,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import type { ProColumns, ProFormInstance } from '@keeco/components/advanced/ProControls';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { rebaseAdminHref, useAdminRouteQuery } from '../../routing';
import {
  type GatewayLLMCaptureSummary,
  type GatewayLLMContextPage,
  type GatewayLLMPayload,
  type GatewayRequestTrace,
  type GatewayRequestTraceQuery,
  type GatewayRequestTraceSpan,
  type GatewayRequestTraceStatistics,
  type GatewayRequestTraceStatusCount,
  type GatewayRequestTraceTrendPoint,
  type GatewayRouteDecision,
  type GatewayRoutingAttempt
} from '@keeco/shared/api';
import {
  CACHE_TOKEN_SERIES,
  buildTraceHighlightGraph,
  formatCacheTokenCaption,
  formatCostByCurrency,
  formatMillisecondsAsSeconds,
  formatTokens,
  normalizeProtocolRouteProtocol,
  protocolRouteStrategyLabel,
  protocolRouteSummary,
  resolveCacheTokenBuckets
} from '@keeco/shared/domain';
import {
  useGatewayLLMContext,
  useGatewayRequestTraceStatistics,
  useGatewayRequestTraces
} from '@keeco/shared/hooks';
import { resolveThemeStyleRoot } from '@keeco/shared/theme';
import { useThemeRevision } from '@keeco/components/basic';
import {
  ProtocolRouteGraphView,
  type ProtocolRouteEdgeVerifyView
} from '@keeco/components/advanced';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  DataProDescriptions,
  DataProDetailHeader,
  DataProSection
} from '@keeco/components/advanced/DataProDetail';
import { DataProTable } from '@keeco/components/advanced';
import { useRemoteTableState, type RemoteTableState } from '@keeco/components';
import { modelDetailPath } from './modelDetailNavigation';
import {
  DEFAULT_GATEWAY_TRACE_FILTERS,
  gatewayTraceSearchEquals,
  gatewayTraceSearchParams,
  gatewayTraceStateFromSearch,
  gatewayTraceStatisticsInterval,
  withDefaultGatewayTraceRange,
  traceDetailPath,
  type GatewayTraceQueryForm
} from './gatewayRequestNavigation';

export type { GatewayTraceQueryForm } from './gatewayRequestNavigation';

const { Text } = Typography;

interface SpanTreeNode {
  span: GatewayRequestTraceSpan;
  children: SpanTreeNode[];
}

interface SpanGanttRow {
  span: GatewayRequestTraceSpan;
  depth: number;
  childCount: number;
  offsetMs: number;
  durationMs: number;
  startMs: number;
  endMs: number;
  spanId: string;
  spanKey: string;
  spanLabel: string;
  statusTone: string;
}

interface GatewayTraceQueryFormValues extends GatewayTraceQueryForm {
  range?: [Dayjs, Dayjs];
}

export function buildGatewayTraceQueryParams(
  filters: GatewayTraceQueryForm,
  tableState: Pick<RemoteTableState, 'page' | 'pageSize'>
): GatewayRequestTraceQuery {
  const search = filters.keyword?.trim() ?? '';
  const agentId = filters.agentId?.trim() ?? '';
  const gatewayRevision = filters.gatewayRevision?.trim() ?? '';
  const base = {
    ...(filters.model?.trim() ? { model: filters.model.trim() } : {}),
    page: tableState.page,
    pageSize: tableState.pageSize,
    status: filters.status === 'all' ? undefined : filters.status,
    callerType: filters.callerType === 'all' ? undefined : filters.callerType || undefined,
    agentId: agentId || undefined,
    gatewayRevision: gatewayRevision || undefined,
    gatewayInstance: filters.gatewayInstance === 'all' ? undefined : filters.gatewayInstance,
    from: filters.from,
    to: filters.to
  };
  if (!search) return base;
  if (/^\d{14}[0-9A-Za-z]{12,}$/.test(search)) {
    return { ...base, requestId: search };
  }
  if (/^[0-9a-f]{32}$/i.test(search)) {
    return { ...base, traceId: search };
  }
  return { ...base, search };
}

export default function GatewayRequestTracesPage() {
  const screens = Grid.useBreakpoint();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { tid: tenantId } = useAdminRouteQuery();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryFormRef = useRef<ProFormInstance<GatewayTraceQueryFormValues> | undefined>(undefined);
  const [tableState, setTableState] = useRemoteTableState({ defaultPageSize: 10 });
  const urlState = useMemo(() => gatewayTraceStateFromSearch(searchParams), [searchParams]);
  const traceFilters = useMemo(
    () => withDefaultGatewayTraceRange(urlState.filters),
    [urlState.filters]
  );
  const traceQueryParams = useMemo(
    () => buildGatewayTraceQueryParams(traceFilters, tableState),
    [tableState, traceFilters]
  );
  const statisticsQueryParams = useMemo(() => {
    const rest = { ...traceQueryParams };
    delete rest.page;
    delete rest.pageSize;
    return {
      ...rest,
      interval: gatewayTraceStatisticsInterval(traceFilters.from, traceFilters.to)
    };
  }, [traceFilters.from, traceFilters.to, traceQueryParams]);
  const requestTracesQuery = useGatewayRequestTraces(traceQueryParams);
  // Do not keep previous statistics across filter changes — stale totals look like invented KPI.
  const statisticsQuery = useGatewayRequestTraceStatistics(statisticsQueryParams);
  const traces = requestTracesQuery.error ? [] : (requestTracesQuery.data?.data ?? []);
  const totalTraces = requestTracesQuery.data?.pagination?.total ?? traces.length;
  const statistics = statisticsQuery.error ? undefined : statisticsQuery.data;

  useEffect(() => {
    const hasFrom = Boolean(searchParams.get('from')?.trim());
    const hasTo = Boolean(searchParams.get('to')?.trim());
    if (hasFrom && hasTo) return;
    const next = new URLSearchParams(searchParams);
    if (!hasFrom && traceFilters.from) next.set('from', traceFilters.from);
    if (!hasTo && traceFilters.to) next.set('to', traceFilters.to);
    if (gatewayTraceSearchEquals(next, searchParams)) return;
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, traceFilters.from, traceFilters.to]);

  useEffect(() => {
    queryFormRef.current?.setFieldsValue({
      ...DEFAULT_GATEWAY_TRACE_FILTERS,
      ...traceFilters,
      range:
        traceFilters.from && traceFilters.to
          ? ([dayjs(traceFilters.from), dayjs(traceFilters.to)] as [Dayjs, Dayjs])
          : undefined
    });
  }, [traceFilters]);

  const syncUrl = (filters: GatewayTraceQueryForm) => {
    const next = gatewayTraceSearchParams({ filters });
    if (tenantId) next.set('tid', tenantId);
    if (gatewayTraceSearchEquals(next, searchParams)) return;
    setSearchParams(next, { replace: true });
  };

  const openTraceDetail = (requestId: string) => {
    navigate(rebaseAdminHref(traceDetailPath(tenantId, requestId), pathname), {
      state: { traceListSearch: searchParams.toString() }
    });
  };

  const handleTraceQuery = (values: GatewayTraceQueryFormValues) => {
    const nextFilters = withDefaultGatewayTraceRange({
      keyword: values.keyword?.trim() ?? '',
      agentId: values.agentId?.trim() ?? '',
      model: values.model?.trim(),
      gatewayRevision: values.gatewayRevision?.trim() ?? '',
      gatewayInstance: values.gatewayInstance ?? 'all',
      status: values.status ?? 'all',
      callerType: values.callerType ?? 'all',
      from: values.range?.[0] ? dayjs(values.range[0]).toISOString() : undefined,
      to: values.range?.[1] ? dayjs(values.range[1]).toISOString() : undefined
    });
    setTableState({ page: 1 });
    syncUrl(nextFilters);
  };

  const resetTraceQuery = () => {
    const nextFilters = withDefaultGatewayTraceRange(DEFAULT_GATEWAY_TRACE_FILTERS);
    queryFormRef.current?.setFieldsValue({
      ...nextFilters,
      range: [dayjs(nextFilters.from), dayjs(nextFilters.to)] as [Dayjs, Dayjs]
    });
    setTableState({ page: 1 });
    syncUrl(nextFilters);
  };

  const traceColumns: ProColumns<GatewayRequestTrace>[] = [
    {
      title: '关键词',
      dataIndex: 'keyword',
      key: 'keyword',
      hideInTable: true,
      order: 7,
      fieldProps: {
        allowClear: true,
        placeholder: '请求 ID / 智能体 / 模型'
      }
    },
    {
      title: '时间范围',
      dataIndex: 'range',
      key: 'range',
      valueType: 'dateTimeRange',
      hideInTable: true,
      order: 0,
      fieldProps: {
        showTime: true
      }
    },
    {
      title: '调用方',
      dataIndex: 'callerType',
      key: 'callerType',
      valueType: 'select',
      order: 5,
      width: 180,
      fieldProps: {
        options: callerTypeOptions,
        allowClear: false
      },
      render: (_value, record) => <CallerCell trace={record} />
    },
    {
      title: 'Agent ID',
      dataIndex: 'agentId',
      key: 'agentId',
      hideInTable: true,
      order: 4,
      fieldProps: {
        allowClear: true,
        placeholder: 'agent id，例如 coding-api'
      }
    },
    {
      title: '模型标识',
      dataIndex: 'model',
      key: 'model',
      hideInTable: true,
      fieldProps: { allowClear: true }
    },
    {
      title: '网关版本',
      dataIndex: 'gatewayRevision',
      key: 'gatewayRevisionSearch',
      hideInTable: true,
      order: 3,
      fieldProps: {
        allowClear: true,
        placeholder: '例如 89c09c12d3f8'
      }
    },
    {
      title: '服务实例',
      dataIndex: 'gatewayInstance',
      key: 'gatewayInstance',
      valueType: 'select',
      hideInTable: true,
      order: 2,
      fieldProps: {
        options: [
          { label: '全部实例', value: 'all' },
          { label: '网关 A', value: 'gateway-a' },
          { label: '网关 B', value: 'gateway-b' },
          { label: '控制面 API', value: 'api' }
        ],
        allowClear: false
      }
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'statusFilter',
      valueType: 'select',
      hideInTable: true,
      order: 1,
      fieldProps: {
        options: [
          { label: '全部状态', value: 'all' },
          { label: '成功', value: 'succeeded' },
          { label: '失败', value: 'failed' }
        ],
        allowClear: false
      }
    },
    {
      title: '请求',
      key: 'request',
      search: false,
      width: 220,
      render: (_value, record) => <RequestCell trace={record} />
    },
    {
      title: '用户',
      key: 'user',
      search: false,
      width: 160,
      responsive: ['md'],
      render: (_value, record) => <UserCell trace={record} />
    },
    {
      title: '模型',
      key: 'modelCell',
      search: false,
      width: 200,
      responsive: ['md'],
      render: (_value, record) => <ModelCell trace={record} />
    },
    {
      title: '网关',
      key: 'gatewayRuntime',
      search: false,
      width: 140,
      render: (_value, record) => <GatewayRuntimeCell trace={record} />
    },
    {
      title: '状态',
      key: 'result',
      search: false,
      width: 120,
      render: (_value, record) => <StatusCell trace={record} />
    },
    {
      title: 'Token',
      key: 'tokens',
      search: false,
      width: 140,
      align: 'right',
      responsive: ['md'],
      render: (_value, record) => <TokenUsageCell trace={record} />
    },
    {
      title: '费用',
      key: 'cost',
      search: false,
      width: 100,
      align: 'right',
      responsive: ['md'],
      render: (_value, record) => (
        <Text>{formatTraceCost(record.costCents, record.costCurrency)}</Text>
      )
    },
    {
      title: '操作',
      key: 'actions',
      valueType: 'option',
      search: false,
      fixed: screens.lg ? 'right' : undefined,
      width: 72,
      render: (_value, record) => (
        <Button
          type="link"
          size="small"
          aria-label="查看请求"
          onClick={(event) => {
            event.stopPropagation();
            openTraceDetail(record.requestId);
          }}
        >
          详情
        </Button>
      )
    }
  ];

  if ([requestTracesQuery.error, statisticsQuery.error].some((error) => error?.status === 403)) {
    return (
      <ProPageContainer surface="admin" className="gateway-request-page">
        <Alert
          type="error"
          showIcon
          title="没有查看企业模型请求的权限"
          action={
            <Button
              size="small"
              onClick={() => {
                void requestTracesQuery.refetch();
                void statisticsQuery.refetch();
              }}
            >
              重试
            </Button>
          }
        />
      </ProPageContainer>
    );
  }

  return (
    <ProPageContainer surface="admin" className="gateway-request-page">
      {statisticsQuery.error ? (
        <Alert
          className="gateway-trace-stats-error"
          type="error"
          showIcon
          title="统计数据加载失败"
          action={
            <Button size="small" onClick={() => void statisticsQuery.refetch()}>
              重试
            </Button>
          }
        />
      ) : null}
      <TraceStatisticsSummary statistics={statistics} loading={statisticsQuery.isLoading} />
      <DataProTable<GatewayRequestTrace, GatewayTraceQueryFormValues>
        rowKey="requestId"
        className="gateway-request-table"
        columns={traceColumns}
        dataSource={traces}
        loading={requestTracesQuery.isLoading}
        listTitle="请求列表"
        total={totalTraces}
        totalUnit="条"
        columnsStateKey="tenant-gateway-request-traces-protable-v2"
        loadError={
          requestTracesQuery.error
            ? {
                message: '请求列表加载失败',
                onRetry: () => {
                  void requestTracesQuery.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{
          initialValues: {
            ...DEFAULT_GATEWAY_TRACE_FILTERS,
            ...traceFilters,
            range:
              traceFilters.from && traceFilters.to
                ? ([dayjs(traceFilters.from), dayjs(traceFilters.to)] as [Dayjs, Dayjs])
                : undefined
          }
        }}
        onSubmit={handleTraceQuery}
        onReset={resetTraceQuery}
        options={{
          reload: () => {
            void requestTracesQuery.refetch();
            void statisticsQuery.refetch();
          }
        }}
        pagination={{
          current: requestTracesQuery.data?.pagination?.current ?? tableState.page,
          pageSize: requestTracesQuery.data?.pagination?.pageSize ?? tableState.pageSize,
          total: totalTraces,
          showSizeChanger: false
        }}
        onChange={(pagination) => {
          setTableState({
            page: pagination.current ?? tableState.page,
            pageSize: pagination.pageSize ?? tableState.pageSize
          });
        }}
        onRow={(record) => ({
          onClick: () => openTraceDetail(record.requestId),
          style: { cursor: 'pointer' }
        })}
        locale={{
          emptyText: '暂无网关请求记录，请调整筛选条件或稍后刷新'
        }}
      />
      <TraceStatisticsCharts
        statistics={statistics}
        loading={statisticsQuery.isLoading}
        error={Boolean(statisticsQuery.error)}
      />
    </ProPageContainer>
  );
}

export function TraceDetail({
  fromMonitor = false,
  tenantId,
  trace,
  selectedSpanId,
  onSelectSpan,
  onOpenSpan
}: {
  fromMonitor?: boolean;
  tenantId: string;
  trace: GatewayRequestTrace;
  selectedSpanId?: string;
  onSelectSpan?: (spanId: string) => void;
  onOpenSpan?: (spanId: string) => void;
}) {
  const request = recordFromSnapshot(trace.requestSnapshot);
  const response = recordFromSnapshot(trace.responseSnapshot);
  const cache = resolveCacheTokenBuckets(trace);
  const user = userIdentity(trace);
  const spanCount = trace.spans?.length || trace.stageEvents?.length || 0;
  const requestItems = hasMeaningfulSnapshot(trace.requestSnapshot)
    ? protocolRequestItems(request, trace)
    : [];
  const responseItems = hasMeaningfulSnapshot(trace.responseSnapshot)
    ? protocolResponseItems(response, trace)
    : [];
  const agentContextItems = agentContextSummaryItems(trace, request);
  const firstChunkLatency = millisecondsSummary(
    snapshotField(response, 'firstChunkLatencyMs', 'first_chunk_latency_ms')
  );
  const error = traceErrorPresentation(trace.errorReason, trace.errorMessage);
  const modelConfigPath = failedTraceModelConfigPath(tenantId, trace);

  const chain = (
    <DataProSection
      title="Trace"
      className="gateway-trace-section"
      extra={spanCount ? <Text type="secondary">{spanCount} Span</Text> : undefined}
    >
      {trace.spans?.length ? (
        <>
          {trace.stageEvents?.length ? (
            <ProCard className="gateway-trace-stage-chain" variant="borderless" size="small">
              <TraceStageChain stages={trace.stageEvents} />
            </ProCard>
          ) : null}
          <SpanGantt
            spans={trace.spans}
            selectedSpanId={selectedSpanId}
            onSelectSpan={onSelectSpan}
            onOpenSpan={onOpenSpan}
          />
        </>
      ) : trace.stageEvents?.length ? (
        <StageTimeline stages={trace.stageEvents} />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="历史记录未采集阶段与 Span 数据" />
      )}
    </DataProSection>
  );
  return (
    <>
      <DataProDetailHeader
        className="gateway-trace-detail-header"
        title={
          <Text strong copyable={{ text: trace.requestId }}>
            {shortId(trace.requestId)}
          </Text>
        }
        meta={
          <>
            <Tag color={traceStatusColor(trace)} variant="filled">
              {traceStatusLabel(trace)} {trace.statusCode || ''}
            </Tag>
            <Tag variant="filled">{trace.streaming ? '流式' : '普通'}</Tag>
            <Text type="secondary">{trace.platformModel || '—'}</Text>
            {modelConfigPath ? (
              <Link to={modelConfigPath} className="gateway-trace-model-config-link">
                打开模型配置
              </Link>
            ) : null}
          </>
        }
      />

      <TraceMetricStrip trace={trace} firstChunkLatency={firstChunkLatency} />

      {trace.errorReason || trace.errorMessage ? (
        <Alert
          className="gateway-trace-error"
          type="error"
          showIcon
          title={error.title}
          description={error.description}
        />
      ) : null}

      {!fromMonitor && chain}

      <DataProSection
        title={fromMonitor ? undefined : '更多信息'}
        className="gateway-trace-more"
        headerBordered
      >
        <Tabs
          defaultActiveKey={fromMonitor ? 'record' : 'io'}
          size="small"
          items={[
            ...(fromMonitor ? [{ key: 'chain', label: '执行链路', children: chain }] : []),
            {
              key: 'io',
              label: '输入输出',
              children: (
                <div className="gateway-request-io">
                  <Tabs
                    size="small"
                    items={[
                      {
                        key: 'request',
                        label: '输入',
                        children: <SnapshotPanel items={requestItems} raw={trace.requestSnapshot} />
                      },
                      {
                        key: 'response',
                        label: '输出',
                        children: (
                          <SnapshotPanel items={responseItems} raw={trace.responseSnapshot} />
                        )
                      }
                    ]}
                  />
                </div>
              )
            },
            {
              key: 'llm',
              label: '原始上下文',
              children: <LLMContextTimeline requestId={trace.requestId} embedded />
            },
            ...(agentContextItems.length > 0
              ? [
                  {
                    key: 'agent',
                    label: 'Agent',
                    children: (
                      <DataProDescriptions column={1}>
                        {agentContextItems.map(([label, value]) => (
                          <DataProDescriptions.Item key={label} label={label}>
                            {value}
                          </DataProDescriptions.Item>
                        ))}
                      </DataProDescriptions>
                    )
                  }
                ]
              : []),
            {
              key: 'record',
              label: '记录信息',
              children: fromMonitor ? (
                <Tabs
                  size="small"
                  items={[
                    {
                      key: 'source',
                      label: '调用来源与模型',
                      children: (
                        <div className="gateway-monitor-record">
                          <TraceCallerRecord trace={trace} user={user} singleColumn />
                          <TraceModelRouteRecord trace={trace} singleColumn />
                        </div>
                      )
                    },
                    {
                      key: 'identity',
                      label: '关联与计量',
                      children: (
                        <div className="gateway-monitor-record">
                          <TraceIdentityRecord trace={trace} />
                          <TraceUsageTimeRecord trace={trace} cache={cache} />
                        </div>
                      )
                    },
                    { key: 'raw', label: '完整记录', children: <JsonPreview value={trace} /> }
                  ]}
                />
              ) : (
                <TraceRecordSectionBody trace={trace} cache={cache} user={user} />
              )
            }
          ]}
        />
      </DataProSection>
    </>
  );
}

/** Full-page Span workspace: metrics, relations, attribute tabs, related list. */
export function TraceSpanDetail({
  tenantId,
  requestId,
  trace,
  span,
  spanPath
}: {
  tenantId: string;
  requestId: string;
  trace: GatewayRequestTrace;
  span: GatewayRequestTraceSpan;
  spanPath: (spanId: string) => string;
}) {
  const location = useLocation();
  const requestPath = rebaseAdminHref(
    traceDetailPath(tenantId, requestId, { spanId: span.spanId }),
    location.pathname
  );
  const tone = stageTone(span.status);
  const parent = trace.spans?.find((item) => item.spanId === span.parentSpanId);
  const children = (trace.spans ?? []).filter((item) => item.parentSpanId === span.spanId);
  const related = [
    ...(parent ? [parent] : []),
    ...children.filter((item) => item.spanId !== span.spanId)
  ];
  const firstChunkLatency = millisecondsSummary(
    snapshotField(span.attributes ?? {}, 'firstChunkLatencyMs', 'first_chunk_latency_ms')
  );

  return (
    <>
      <DataProDetailHeader
        className="gateway-trace-detail-header"
        title={<Text strong>{spanDisplayName(span)}</Text>}
        meta={
          <>
            <Tag color={spanKindTagColor(span.kind)} variant="filled">
              {spanKindLabel(span.kind)}
            </Tag>
            <Tag color={spanStatusTagColor(tone)} variant="filled">
              {stageStatusLabel(span.status)}
            </Tag>
            <Text type="secondary" copyable={{ text: span.spanId }}>
              {shortId(span.spanId)}
            </Text>
            <Link to={requestPath} state={location.state}>
              返回请求
            </Link>
          </>
        }
      />

      <StatisticCard.Group direction="row" className="gateway-span-detail-stats">
        <StatisticCard
          statistic={{
            title: '耗时',
            value: formatMillisecondsAsSeconds(span.durationMs)
          }}
        />
        <StatisticCard
          statistic={{
            title: '首包',
            value: firstChunkLatency || '—'
          }}
        />
        <StatisticCard
          statistic={{
            title: '输入 Token',
            value: span.promptTokens != null ? formatTokens(span.promptTokens) : '—'
          }}
        />
        <StatisticCard
          statistic={{
            title: '输出 Token',
            value: span.completionTokens != null ? formatTokens(span.completionTokens) : '—'
          }}
        />
        <StatisticCard
          statistic={{
            title: '总 Token',
            value: span.totalTokens != null ? formatTokens(span.totalTokens) : '—'
          }}
        />
        <StatisticCard
          statistic={{
            title: '费用',
            value:
              span.costCents != null
                ? formatTraceCost(span.costCents, span.costCurrency || 'UNKNOWN')
                : '—'
          }}
        />
      </StatisticCard.Group>

      <DataProSection title="调用关系">
        <DataProDescriptions column={{ xs: 1, sm: 2 }}>
          <DataProDescriptions.Item label="父 Span">
            {parent ? (
              <Link state={location.state} to={spanPath(parent.spanId)}>
                {spanDisplayName(parent)}
              </Link>
            ) : (
              '—'
            )}
          </DataProDescriptions.Item>
          <DataProDescriptions.Item label="子 Span">
            {children.length
              ? children.map((child, index) => (
                  <span key={child.spanId}>
                    {index > 0 ? ' · ' : null}
                    <Link state={location.state} to={spanPath(child.spanId)}>
                      {spanDisplayName(child)}
                    </Link>
                  </span>
                ))
              : '—'}
          </DataProDescriptions.Item>
          <DataProDescriptions.Item label="所属请求">
            <Link to={requestPath} state={location.state}>
              {shortId(requestId)}
            </Link>
          </DataProDescriptions.Item>
          <DataProDescriptions.Item label="模型">
            {trace.platformModel || '—'}
          </DataProDescriptions.Item>
        </DataProDescriptions>
      </DataProSection>

      <DataProSection title="步骤详情">
        <Tabs
          size="small"
          items={[
            {
              key: 'attributes',
              label: '属性',
              children: <SpanAttributesPanel span={span} />
            },
            {
              key: 'io',
              label: '出入',
              children: <SpanIOPanel span={span} />
            },
            {
              key: 'raw',
              label: '原始',
              children: <JsonPreview value={span} />
            }
          ]}
        />
      </DataProSection>

      {related.length > 0 ? (
        <DataProSection title="相关 Span" extra={<Text type="secondary">{related.length} 条</Text>}>
          <div className="gateway-span-related-list">
            {related.map((item) => (
              <Flex
                key={item.spanId}
                justify="space-between"
                align="center"
                gap={12}
                wrap
                className="gateway-span-related-row"
              >
                <Space wrap size={8}>
                  <Link state={location.state} to={spanPath(item.spanId)}>
                    <Text strong>{spanDisplayName(item)}</Text>
                  </Link>
                  <Tag color={spanKindTagColor(item.kind)} variant="filled">
                    {spanKindLabel(item.kind)}
                  </Tag>
                  <Tag color={spanStatusTagColor(stageTone(item.status))} variant="filled">
                    {stageStatusLabel(item.status)}
                  </Tag>
                </Space>
                <Text type="secondary">{formatMillisecondsAsSeconds(item.durationMs)}</Text>
              </Flex>
            ))}
          </div>
        </DataProSection>
      ) : null}
    </>
  );
}

function traceTokenValue(trace: GatewayRequestTrace, count: number) {
  return count > 0 || recordFromSnapshot(trace.responseSnapshot).usageReported === true
    ? formatTokens(count)
    : '未返回';
}

function TraceMetricStrip({
  trace,
  firstChunkLatency
}: {
  trace: GatewayRequestTrace;
  firstChunkLatency?: string;
}) {
  const items = [
    { key: 'latency', title: '耗时', value: formatTraceLatency(trace) },
    { key: 'tokens', title: 'Token', value: traceTokenValue(trace, trace.totalTokens) },
    {
      key: 'cost',
      title: '费用',
      value: formatTraceCost(trace.costCents, trace.costCurrency)
    },
    ...(firstChunkLatency ? [{ key: 'first-chunk', title: '首包', value: firstChunkLatency }] : [])
  ];
  return (
    <Row gutter={[12, 12]} className="gateway-trace-metrics">
      {items.map((item) => (
        <Col key={item.key} xs={12} sm={items.length > 3 ? 6 : 8}>
          <div className="gateway-trace-metric">
            <Statistic title={item.title} value={item.value} />
          </div>
        </Col>
      ))}
    </Row>
  );
}

function LLMContextTimeline({
  requestId,
  embedded = false
}: {
  requestId: string;
  embedded?: boolean;
}) {
  const [cursor, setCursor] = useState({ requestId, afterId: 0 });
  const [loadedPage, setLoadedPage] = useState<GatewayLLMContextPage>();
  const afterId = cursor.requestId === requestId ? cursor.afterId : 0;
  const contextQuery = useGatewayLLMContext(
    requestId,
    { afterId, limit: 100 },
    { enabled: Boolean(requestId) }
  );
  const currentPage = contextQuery.data?.requestId === requestId ? contextQuery.data : undefined;

  useEffect(() => {
    if (!currentPage) return;
    setLoadedPage((previous) => ({
      ...currentPage,
      data: mergeLLMPayloads(
        previous?.requestId === requestId ? previous.data : [],
        currentPage.data
      )
    }));
  }, [currentPage, requestId]);

  const previousPage = loadedPage?.requestId === requestId ? loadedPage : undefined;
  const payloads = useMemo(
    () => mergeLLMPayloads(previousPage?.data ?? [], currentPage?.data ?? []),
    [currentPage?.data, previousPage?.data]
  );
  const capture = currentPage?.capture ?? previousPage?.capture;
  const pagination = currentPage?.pagination ?? previousPage?.pagination;
  const isInitialLoading = contextQuery.isLoading && payloads.length === 0;

  const body = (
    <Space orientation="vertical" size={12} className="gateway-llm-context-stack">
      {embedded && capture ? <LLMCaptureSummary summary={capture} /> : null}
      <LLMCaptureNotice summary={capture} />

      {contextQuery.error ? (
        <Alert
          type="error"
          showIcon
          title="模型上下文加载失败"
          description={contextQuery.error.message}
          action={
            <Button size="small" onClick={() => void contextQuery.refetch()}>
              重试
            </Button>
          }
        />
      ) : null}

      {isInitialLoading ? (
        <div className="gateway-llm-context-loading">
          <Spin size="small" />
          <Text type="secondary">加载中</Text>
        </div>
      ) : null}

      {!isInitialLoading && !contextQuery.error && payloads.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            capture?.status === 'pending'
              ? '原始上下文尚未写入，请稍后刷新'
              : '历史记录未采集完整模型上下文'
          }
        />
      ) : null}

      {payloads.length > 0 ? (
        <Timeline
          className="gateway-llm-timeline"
          aria-label="模型原始上下文时间线"
          items={payloads.map((payload) => ({
            key: String(payload.id),
            color: payload.isTerminal ? 'gray' : payload.kind === 'llm_request' ? 'blue' : 'green',
            content: <LLMPayloadTimelineItem requestId={requestId} payload={payload} />
          }))}
        />
      ) : null}

      {pagination?.hasMore ? (
        <Button
          loading={contextQuery.isFetching}
          aria-label="加载更多上下文"
          onClick={() => setCursor({ requestId, afterId: Math.max(0, pagination.nextAfterId) })}
        >
          加载更多
        </Button>
      ) : null}
    </Space>
  );

  if (embedded) {
    return <div className="gateway-llm-context gateway-llm-context-embedded">{body}</div>;
  }

  return (
    <DataProSection
      title="原始上下文"
      className="gateway-llm-context"
      extra={capture ? <LLMCaptureSummary summary={capture} /> : undefined}
    >
      {body}
    </DataProSection>
  );
}

function LLMCaptureSummary({ summary }: { summary: GatewayLLMCaptureSummary }) {
  return (
    <Space size={6} wrap>
      <Tag color={llmCaptureStatusColor(summary.status)} variant="filled">
        {llmCaptureStatusLabel(summary.status)}
      </Tag>
      <Text type="secondary">
        请求 {formatByteCount(summary.requestBytes)} · 响应 {formatByteCount(summary.responseBytes)}
        {summary.responseChunks ? ` · ${summary.responseChunks} 个响应分片` : ''}
      </Text>
    </Space>
  );
}

function LLMCaptureNotice({ summary }: { summary?: GatewayLLMCaptureSummary }) {
  if (!summary || summary.status === 'complete' || summary.status === 'unavailable') return null;
  if (summary.status === 'failed') {
    return (
      <Alert
        type="warning"
        showIcon
        title="Trace 采集不完整"
        description={summary.error || '已写入部分字节仍可查看'}
      />
    );
  }
  return <Alert type="info" showIcon title="采集中" description="刷新可看到新载荷" />;
}

function LLMPayloadTimelineItem({
  requestId,
  payload
}: {
  requestId: string;
  payload: GatewayLLMPayload;
}) {
  return (
    <div className="gateway-llm-timeline-item">
      <Flex align="center" gap={6} wrap>
        <Tag
          color={payload.kind === 'llm_request' ? 'blue' : payload.isTerminal ? 'default' : 'green'}
          variant="filled"
          title={payload.kind}
        >
          {llmPayloadKindLabel(payload.kind)}
        </Tag>
        <Text code strong>
          {payload.kind}
        </Text>
        <Tag variant="filled">#{payload.sequence}</Tag>
        {payload.isStream ? <Tag variant="filled">流式</Tag> : null}
      </Flex>
      <Text type="secondary">
        {formatDateTime(payload.observedAt)} · {payload.protocol || '—'} ·{' '}
        {formatByteCount(payload.byteLength)}
      </Text>
      {payload.isTerminal ? null : (
        <Collapse
          size="small"
          className="gateway-llm-payload-collapse"
          defaultActiveKey={payload.sequence === 0 ? ['payload'] : []}
          items={[
            {
              key: 'payload',
              label: '载荷',
              children: <LLMPayloadViewer requestId={requestId} payload={payload} />
            }
          ]}
        />
      )}
    </div>
  );
}

function LLMPayloadViewer({
  requestId,
  payload
}: {
  requestId: string;
  payload: GatewayLLMPayload;
}) {
  const decoded = useMemo(() => decodeLLMPayload(payload), [payload]);
  const sseFrames = useMemo(
    () =>
      decoded.text && isEventStreamMedia(payload.mediaType) ? parseSSEFrames(decoded.text) : [],
    [decoded.text, payload.mediaType]
  );
  if (!decoded.bytes) {
    return <Alert type="error" showIcon title="载荷 Base64 无法解码" description={decoded.error} />;
  }

  const defaultTab = decoded.formattedJSON ? 'formatted' : sseFrames.length > 0 ? 'sse' : 'raw';

  return (
    <Space orientation="vertical" size={8} className="gateway-llm-payload-viewer">
      <Flex gap={8} wrap align="center">
        <Button
          size="small"
          aria-label="下载原始字节"
          onClick={() => downloadLLMPayload(requestId, payload, decoded.bytes!)}
        >
          下载原始字节
        </Button>
        {decoded.text !== undefined ? (
          <Text copyable={{ text: decoded.text }} type="secondary">
            复制原始文本
          </Text>
        ) : null}
        {decoded.formattedJSON ? (
          <Text copyable={{ text: decoded.formattedJSON }} type="secondary">
            复制 JSON
          </Text>
        ) : null}
        <Tooltip title={payload.sha256}>
          <Text copyable={{ text: payload.sha256 }} type="secondary">
            SHA-256 {payload.sha256.slice(0, 12)}…
          </Text>
        </Tooltip>
      </Flex>

      {decoded.lengthMismatch ? (
        <Alert
          type="warning"
          showIcon
          title="载荷长度校验异常"
          description={`接口声明 ${payload.byteLength} 字节，实际解码 ${decoded.bytes.byteLength} 字节。`}
        />
      ) : null}

      {decoded.text === undefined ? (
        <Alert
          type="info"
          showIcon
          title="二进制原始载荷"
          description="该载荷不是有效 UTF-8 文本，请下载原始文件查看。"
        />
      ) : (
        <Tabs
          size="small"
          defaultActiveKey={defaultTab}
          className="gateway-llm-payload-tabs"
          items={[
            ...(decoded.formattedJSON
              ? [
                  {
                    key: 'formatted',
                    label: 'JSON',
                    children: (
                      <pre className="gateway-llm-payload-preview">{decoded.formattedJSON}</pre>
                    )
                  }
                ]
              : []),
            ...(sseFrames.length > 0
              ? [
                  {
                    key: 'sse',
                    label: `SSE (${sseFrames.length})`,
                    children: (
                      <Timeline
                        className="gateway-sse-timeline"
                        aria-label="SSE 事件时间线"
                        items={sseFrames.map((frame, index) => ({
                          key: `${index}-${frame.event || 'message'}`,
                          color: 'blue',
                          content: (
                            <Space orientation="vertical" size={4} className="gateway-sse-frame">
                              <Flex gap={6} wrap>
                                <Tag variant="filled">{frame.event || 'message'}</Tag>
                                {frame.id ? <Tag variant="filled">id {frame.id}</Tag> : null}
                              </Flex>
                              <pre className="gateway-llm-payload-preview gateway-sse-frame-body">
                                {frame.data || '(空 data)'}
                              </pre>
                            </Space>
                          )
                        }))}
                      />
                    )
                  }
                ]
              : []),
            {
              key: 'raw',
              label: '原始文本',
              children: <pre className="gateway-llm-payload-preview">{decoded.text}</pre>
            }
          ]}
        />
      )}
    </Space>
  );
}

function TraceRecordSectionBody({
  trace,
  cache,
  user
}: {
  trace: GatewayRequestTrace;
  cache: ReturnType<typeof resolveCacheTokenBuckets>;
  user: ReturnType<typeof userIdentity>;
}) {
  return (
    <div className="gateway-trace-record">
      <Tabs
        size="small"
        items={[
          {
            key: 'identity',
            label: '标识与状态',
            forceRender: true,
            children: <TraceIdentityRecord trace={trace} />
          },
          {
            key: 'caller',
            label: '调用方',
            forceRender: true,
            children: <TraceCallerRecord trace={trace} user={user} />
          },
          {
            key: 'route',
            label: '模型与路由',
            forceRender: true,
            children: <TraceModelRouteRecord trace={trace} />
          },
          {
            key: 'usage',
            label: '用量与时间',
            forceRender: true,
            children: <TraceUsageTimeRecord trace={trace} cache={cache} />
          },
          {
            key: 'raw',
            label: '完整记录',
            forceRender: true,
            children: <JsonPreview value={trace} />
          }
        ]}
      />
    </div>
  );
}

function TraceIdentityRecord({ trace }: { trace: GatewayRequestTrace }) {
  const error = traceErrorPresentation(trace.errorReason, trace.errorMessage);
  return (
    <DataProDescriptions>
      <DataProDescriptions.Item label="请求 ID">
        {copyableRecordValue(trace.requestId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="Trace ID">
        {copyableRecordValue(trace.traceId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="租户 ID">
        {copyableRecordValue(trace.tenantId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="团队 ID">
        {copyableRecordValue(trace.teamId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="实例 ID">
        {copyableRecordValue(trace.instanceId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="操作">
        {recordValue(trace.operation)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="状态">
        <Space size={4} wrap>
          <Tag color={traceStatusColor(trace)} variant="filled">
            {traceStatusLabel(trace)}
          </Tag>
          <Text type="secondary">{recordValue(trace.status)}</Text>
        </Space>
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="阶段">{recordValue(trace.stage)}</DataProDescriptions.Item>
      <DataProDescriptions.Item label="状态码">{trace.statusCode}</DataProDescriptions.Item>
      <DataProDescriptions.Item label="请求模式">
        <Tag variant="filled">{trace.streaming ? '流式' : '普通'}</Tag>
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="错误原因">
        {recordValue(trace.errorReason)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="错误消息">
        {trace.errorReason || trace.errorMessage ? error.description : '—'}
      </DataProDescriptions.Item>
    </DataProDescriptions>
  );
}

function TraceCallerRecord({
  trace,
  singleColumn,
  user
}: {
  singleColumn?: boolean;
  trace: GatewayRequestTrace;
  user: ReturnType<typeof userIdentity>;
}) {
  const caller = resolveCallerPresentation(trace);
  return (
    <DataProDescriptions
      column={singleColumn ? 1 : undefined}
      title={singleColumn ? '调用来源' : undefined}
    >
      <DataProDescriptions.Item label="调用方">
        <Space size={4} wrap>
          <Text>{caller.name}</Text>
          {caller.name !== caller.label ? <Tag variant="filled">{caller.label}</Tag> : null}
        </Space>
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="接入信息">{caller.client}</DataProDescriptions.Item>
      <DataProDescriptions.Item label="用户">{user.name}</DataProDescriptions.Item>
      <DataProDescriptions.Item label="用户邮箱">
        {copyableRecordValue(trace.userEmail)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="用户 ID">
        {copyableRecordValue(trace.userId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="调用方类型">
        {recordCodeValue(caller.label, trace.callerType)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="调用方名称">
        {recordValue(trace.callerName)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="调用运行时">
        {recordValue(trace.callerRuntime)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="Agent 名称">
        {recordValue(trace.agentName)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="Agent ID">
        {copyableRecordValue(trace.agentId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="应用 ID">
        {copyableRecordValue(trace.applicationId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="应用类型">
        {recordValue(trace.appKind)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="客户端名称">
        {recordValue(trace.clientLabel)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="客户端 ID">
        {copyableRecordValue(trace.clientId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="客户端类型">
        {recordValue(trace.clientKind)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="客户端应用">
        {recordValue(trace.clientApp)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="客户端版本">
        {recordValue(trace.clientVersion)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="识别方式">
        {recordValue(trace.clientDetection)}
      </DataProDescriptions.Item>
    </DataProDescriptions>
  );
}

function TraceModelRouteRecord({
  trace,
  singleColumn
}: {
  trace: GatewayRequestTrace;
  singleColumn?: boolean;
}) {
  const route = trace.routeDecision ?? {};
  const attempts = resolveRoutingAttempts(route);
  const resolvedRoute = resolveTraceRouteEdge(route, attempts);
  const callVerification = resolveTraceRouteCallVerification(trace, attempts, resolvedRoute);
  const summary =
    resolvedRoute.ingressProtocol && resolvedRoute.upstreamProtocol && resolvedRoute.strategy
      ? protocolRouteSummary(
          resolvedRoute.ingressProtocol,
          resolvedRoute.upstreamProtocol,
          resolvedRoute.strategy
        )
      : null;
  const highlightGraph = buildTraceHighlightGraph(
    trace.modelCatalogId || trace.modelId || 'trace',
    resolvedRoute.ingressProtocol,
    resolvedRoute.upstreamProtocol,
    resolvedRoute.strategy
  );
  const showHighlightGraph = Boolean(
    resolvedRoute.ingressProtocol && resolvedRoute.upstreamProtocol
  );

  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <DataProDescriptions
        column={singleColumn ? 1 : undefined}
        title={singleColumn ? '模型与路由' : undefined}
      >
        <DataProDescriptions.Item label="供应商">
          {recordValue(trace.provider)}
        </DataProDescriptions.Item>
        <DataProDescriptions.Item label="供应商 ID">
          {copyableRecordValue(trace.providerId)}
        </DataProDescriptions.Item>
        <DataProDescriptions.Item label="平台模型">
          {recordValue(trace.platformModel)}
        </DataProDescriptions.Item>
        <DataProDescriptions.Item label="上游模型">
          {recordValue(trace.upstreamModel)}
        </DataProDescriptions.Item>
        <DataProDescriptions.Item label="模型名称">
          {recordValue(trace.modelName)}
        </DataProDescriptions.Item>
        <DataProDescriptions.Item label="模型 ID">
          {copyableRecordValue(trace.modelId)}
        </DataProDescriptions.Item>
        <DataProDescriptions.Item label="模型目录 ID">
          {copyableRecordValue(trace.modelCatalogId)}
        </DataProDescriptions.Item>
      </DataProDescriptions>
      <div className="gateway-trace-route-decision">
        <Text strong>路由决策</Text>
        {hasMeaningfulSnapshot(trace.routeDecision) ? (
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {summary ? <Text>{summary}</Text> : null}
            {resolvedRoute.requestedProtocol ? (
              <Text type="secondary">
                请求协议：
                {normalizeProtocolRouteProtocol(resolvedRoute.requestedProtocol) ??
                  resolvedRoute.requestedProtocol}
                {resolvedRoute.protocolMode ? ` · 模式 ${resolvedRoute.protocolMode}` : ''}
              </Text>
            ) : null}
            {showHighlightGraph ? (
              <ProtocolRouteGraphView
                mode="highlight"
                graph={highlightGraph}
                providerName={trace.provider}
                highlight={{
                  ingressProtocol: resolvedRoute.ingressProtocol ?? '',
                  upstreamProtocol: resolvedRoute.upstreamProtocol ?? '',
                  strategy: resolvedRoute.strategy
                }}
                verification={callVerification ? [callVerification] : null}
                // Color the selected edge by call outcome; keep Trace timeline as the detail list.
                verificationFocus={[]}
              />
            ) : null}
            {attempts.length > 0 ? (
              <Timeline
                items={attempts.map((attempt, index) => ({
                  color: attemptOutcomeColor(attempt.outcome),
                  content: (
                    <Space orientation="vertical" size={0}>
                      <Text>
                        #{attempt.order ?? attempt.attempt ?? index + 1}{' '}
                        {attempt.phase ? `${attempt.phase} · ` : ''}
                        {attemptOutcomeLabel(attempt.outcome, attempt.phase)}
                      </Text>
                      <Text type="secondary">
                        {[
                          attempt.ingressProtocol
                            ? `入 ${normalizeProtocolRouteProtocol(attempt.ingressProtocol) ?? attempt.ingressProtocol}`
                            : null,
                          attempt.upstreamProtocol
                            ? `出 ${normalizeProtocolRouteProtocol(attempt.upstreamProtocol) ?? attempt.upstreamProtocol}`
                            : null,
                          attempt.strategy ? protocolRouteStrategyLabel(attempt.strategy) : null,
                          attempt.channel ? `通道 ${attempt.channel}` : null,
                          attempt.reason
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </Text>
                    </Space>
                  )
                }))}
              />
            ) : null}
            <Collapse
              ghost
              items={[
                {
                  key: 'raw-route-decision',
                  label: '原始路由决策',
                  children: <JsonPreview value={trace.routeDecision} />
                }
              ]}
            />
          </Space>
        ) : (
          <Text type="secondary">历史记录未采集路由决策</Text>
        )}
      </div>
    </Space>
  );
}

function TraceUsageTimeRecord({
  trace,
  cache
}: {
  trace: GatewayRequestTrace;
  cache: ReturnType<typeof resolveCacheTokenBuckets>;
}) {
  return (
    <DataProDescriptions>
      <DataProDescriptions.Item label="输入 Token">
        {traceTokenValue(trace, trace.promptTokens)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="输出 Token">
        {traceTokenValue(trace, trace.completionTokens)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="总量 Token">
        {traceTokenValue(trace, trace.totalTokens)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="缓存 Token">
        {traceTokenValue(trace, trace.cachedTokens)}
      </DataProDescriptions.Item>
      {CACHE_TOKEN_SERIES.map((series) => (
        <DataProDescriptions.Item key={series.key} label={series.label}>
          {traceTokenValue(trace, cache[series.key])}
        </DataProDescriptions.Item>
      ))}
      <DataProDescriptions.Item label="显式缓存创建（5 分钟）">
        {traceTokenValue(trace, trace.explicitCacheCreate5mTokens)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="显式缓存创建（1 小时）">
        {traceTokenValue(trace, trace.explicitCacheCreate1hTokens)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="费用">
        {formatTraceCost(trace.costCents, trace.costCurrency)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="计费币种">
        {recordValue(trace.costCurrency)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="总耗时">
        {formatTraceLatency(trace)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="创建时间">
        {formatDateTime(trace.createdAt)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="更新时间">
        {formatDateTime(trace.updatedAt)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="完成时间">
        {trace.completedAt ? formatDateTime(trace.completedAt) : '—'}
      </DataProDescriptions.Item>
    </DataProDescriptions>
  );
}

function SnapshotPanel({ items, raw }: { items: Array<[string, string]>; raw: unknown }) {
  const hasRaw =
    raw != null &&
    !(typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw as object).length === 0);
  if (items.length === 0 && !hasRaw) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="历史记录未采集该摘要" />;
  }
  return (
    <Space orientation="vertical" size={12} className="gateway-snapshot-panel">
      {items.length > 0 ? (
        <Flex gap={8} wrap className="gateway-snapshot-chips">
          {items.map(([label, value]) => (
            <Tag key={label} variant="filled" className="gateway-snapshot-chip">
              <Text type="secondary">{label}</Text>
              <Text strong>{value}</Text>
            </Tag>
          ))}
        </Flex>
      ) : null}
      {hasRaw ? (
        <Collapse
          ghost
          bordered={false}
          size="small"
          className="gateway-snapshot-raw"
          items={[
            {
              key: 'raw',
              label: '原始 JSON',
              children: <JsonPreview value={raw} />
            }
          ]}
        />
      ) : null}
    </Space>
  );
}

function RequestCell({ trace }: { trace: GatewayRequestTrace }) {
  return (
    <Space orientation="vertical" size={0} className="gateway-table-cell">
      <Text ellipsis={{ tooltip: formatDateTime(trace.createdAt) }}>
        {formatDateTime(trace.createdAt)}
      </Text>
      <Text
        type="secondary"
        copyable={{ text: trace.requestId }}
        ellipsis={{ tooltip: trace.requestId }}
      >
        {shortId(trace.requestId)}
      </Text>
    </Space>
  );
}

function CallerCell({ trace }: { trace: GatewayRequestTrace }) {
  const caller = resolveCallerPresentation(trace);
  return (
    <Space orientation="vertical" size={0} className="gateway-table-cell">
      <Text ellipsis={{ tooltip: caller.name }}>{caller.name}</Text>
      <Space size={4} wrap={false}>
        {caller.id ? (
          <Text type="secondary" copyable={{ text: caller.id }} ellipsis={{ tooltip: caller.id }}>
            {caller.id}
          </Text>
        ) : null}
        <Text type="secondary" ellipsis={{ tooltip: caller.client }}>
          {caller.client}
        </Text>
      </Space>
    </Space>
  );
}

function UserCell({ trace }: { trace: GatewayRequestTrace }) {
  const identity = userIdentity(trace);
  return (
    <Space orientation="vertical" size={0} className="gateway-table-cell">
      <Text ellipsis={{ tooltip: identity.name }}>{identity.name}</Text>
      <Text
        type="secondary"
        {...(identity.copyValue ? { copyable: { text: identity.copyValue } } : {})}
        ellipsis={{ tooltip: identity.secondary }}
      >
        {identity.secondary}
      </Text>
    </Space>
  );
}

function TokenUsageCell({ trace }: { trace: GatewayRequestTrace }) {
  const cache = resolveCacheTokenBuckets(trace);
  const cacheCaption = formatCacheTokenCaption(cache, formatTokens);
  const breakdown = `入 ${formatTokens(trace.promptTokens)} · 出 ${formatTokens(trace.completionTokens)}`;
  return (
    <Tooltip title={cacheCaption || undefined}>
      <Space orientation="vertical" size={0} className="gateway-table-cell gateway-table-cell-end">
        <Text>{formatTokens(trace.totalTokens)}</Text>
        <Text type="secondary">{breakdown}</Text>
      </Space>
    </Tooltip>
  );
}

function ModelCell({ trace }: { trace: GatewayRequestTrace }) {
  const model = trace.platformModel || '—';
  const provider = trace.provider || '—';
  return (
    <Space orientation="vertical" size={0} className="gateway-table-cell">
      <Text ellipsis={{ tooltip: model }}>{model}</Text>
      <Text type="secondary" ellipsis={{ tooltip: provider }}>
        {provider}
      </Text>
    </Space>
  );
}

function GatewayRuntimeCell({ trace }: { trace: GatewayRequestTrace }) {
  const route = recordFromSnapshot(trace.routeDecision);
  const revision = stringSummary(route.gatewayRevision);
  const instance = stringSummary(route.gatewayInstance);
  if (!revision && !instance) {
    return <Text type="secondary">网关信息未记录</Text>;
  }
  return (
    <Space orientation="vertical" size={0} className="gateway-table-cell">
      <Text
        copyable={revision ? { text: revision } : undefined}
        ellipsis={{ tooltip: revision || undefined }}
      >
        {revision || '版本未知'}
      </Text>
      <Text type="secondary">{gatewayInstanceLabel(instance)}</Text>
    </Space>
  );
}

function StatusCell({ trace }: { trace: GatewayRequestTrace }) {
  return (
    <Space orientation="vertical" size={2} className="gateway-table-cell">
      <Tag color={traceStatusColor(trace)} variant="filled">
        {traceStatusLabel(trace)} {trace.statusCode || ''}
      </Tag>
      <Text type="secondary">
        {trace.streaming ? '流式' : '普通'} · {formatMillisecondsAsSeconds(trace.latencyMs)}
      </Text>
    </Space>
  );
}

function SpanGantt({
  spans,
  selectedSpanId,
  onSelectSpan,
  onOpenSpan
}: {
  spans: GatewayRequestTraceSpan[];
  selectedSpanId?: string;
  onSelectSpan?: (spanId: string) => void;
  onOpenSpan?: (spanId: string) => void;
}) {
  const { rows, totalMs } = useMemo(() => buildSpanGantt(spans), [spans]);
  const [internalSelectedId, setInternalSelectedId] = useState<string>();
  const [view, setView] = useState('timeline');
  const expandableIds = useMemo(
    () => rows.filter((row) => row.childCount > 0).map((row) => row.spanId),
    [rows]
  );
  const spanSignature = useMemo(() => rows.map((row) => row.spanId).join('|'), [rows]);
  const [expandedIds, setExpandedIds] = useState<string[]>(() =>
    rows.filter((row) => row.childCount > 0).map((row) => row.spanId)
  );

  useEffect(() => {
    setExpandedIds(rows.filter((row) => row.childCount > 0).map((row) => row.spanId));
  }, [spanSignature, rows]);

  const expandedSet = useMemo(() => new Set(expandedIds), [expandedIds]);
  const visibleRows = useMemo(() => filterExpandedTreeRows(rows, expandedSet), [rows, expandedSet]);
  const activeId =
    selectedSpanId && rows.some((row) => row.span.spanId === selectedSpanId)
      ? selectedSpanId
      : internalSelectedId && rows.some((row) => row.span.spanId === internalSelectedId)
        ? internalSelectedId
        : rows[0]?.span.spanId;
  const selected = rows.find((row) => row.span.spanId === activeId)?.span;
  if (rows.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可用 Span 时间线" />;
  }

  const selectSpan = (spanId: string) => {
    onSelectSpan?.(spanId);
    if (!onSelectSpan) setInternalSelectedId(spanId);
  };

  const toggleExpand = (spanId: string, event?: { stopPropagation(): void }) => {
    event?.stopPropagation();
    setExpandedIds((current) =>
      current.includes(spanId) ? current.filter((id) => id !== spanId) : [...current, spanId]
    );
  };

  const treeControls =
    expandableIds.length > 0 ? (
      <Space size={4} wrap>
        <Button type="link" size="small" onClick={() => setExpandedIds(expandableIds)}>
          全部展开
        </Button>
        <Button type="link" size="small" onClick={() => setExpandedIds([])}>
          全部折叠
        </Button>
        <Text type="secondary">时间窗 {formatMillisecondsAsSeconds(totalMs)}</Text>
      </Space>
    ) : (
      <Text type="secondary">时间窗 {formatMillisecondsAsSeconds(totalMs)}</Text>
    );

  return (
    <ProCard className="gateway-trace-workspace gateway-trace-gantt" variant="outlined">
      <Flex
        justify="space-between"
        align="center"
        wrap
        gap={8}
        className="gateway-trace-workspace-toolbar"
      >
        {treeControls}
      </Flex>
      <Row gutter={[12, 12]} className="gateway-trace-workspace-grid">
        <Col xs={24} lg={7}>
          <div className="gateway-span-tree-column" role="tree" aria-label="Trace Span 调用树">
            {visibleRows.map((row) => {
              const tone = stageTone(row.span.status);
              const active = row.spanId === activeId;
              const depth = Math.min(row.depth, 6);
              const expanded = expandedSet.has(row.spanId);
              return (
                <TreeRow
                  key={`tree-${row.spanKey}`}
                  selected={active}
                  expanded={row.childCount > 0 ? expanded : undefined}
                  onToggle={row.childCount > 0 ? () => toggleExpand(row.spanId) : undefined}
                  toggleLabel={expanded ? '折叠子 Span' : '展开子 Span'}
                  data-timeline-span={row.spanId}
                  data-span-depth={depth}
                  data-child-count={row.childCount}
                  onSelect={() => selectSpan(row.spanId)}
                >
                  <div
                    className="gateway-span-tree-meta"
                    style={{ paddingInlineStart: `${depth * 16}px` }}
                  >
                    <Text strong ellipsis className="gateway-span-tree-name">
                      {spanDisplayName(row.span)}
                    </Text>
                    <Tag color={spanKindTagColor(row.span.kind)} variant="filled">
                      {spanKindLabel(row.span.kind)}
                    </Tag>
                    <Tag color={spanStatusTagColor(tone)} variant="filled">
                      {stageStatusLabel(row.span.status)}
                    </Tag>
                    <Text type="secondary" className="gateway-span-tree-duration">
                      {formatMillisecondsAsSeconds(row.durationMs)}
                    </Text>
                    {row.span.totalTokens ? (
                      <Text type="secondary">{formatTokens(row.span.totalTokens)} tok</Text>
                    ) : null}
                    {row.childCount > 0 ? <Text type="secondary">{row.childCount} 子</Text> : null}
                  </div>
                </TreeRow>
              );
            })}
          </div>
        </Col>
        <Col xs={24} lg={10}>
          <Tabs
            size="small"
            className="gateway-trace-view-tabs"
            activeKey={view}
            onChange={setView}
            items={[
              {
                key: 'timeline',
                label: '时间轴',
                forceRender: true,
                children: (
                  <div className="gateway-span-lane-column">
                    <div className="gateway-span-tree-axis gateway-span-lane-axis" aria-hidden>
                      <div className="gateway-span-tree-axis-ticks">
                        {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
                          <span key={tick}>{formatWaterfallTick(totalMs * tick)}</span>
                        ))}
                      </div>
                    </div>
                    {visibleRows.map((row) => {
                      const tone = stageTone(row.span.status);
                      const active = row.spanId === activeId;
                      const left = Math.min(100, Math.max(0, (row.startMs / totalMs) * 100));
                      const width = Math.max(0.8, ((row.endMs - row.startMs) / totalMs) * 100);
                      const barClass =
                        tone === 'failed'
                          ? 'gateway-span-tree-bar-failed'
                          : `gateway-span-tree-bar-kind-${spanKindBarClass(row.span.kind)}`;
                      return (
                        <ControlButton
                          key={`lane-${row.spanKey}`}
                          htmlType="button"
                          className={[
                            'gateway-span-lane-row',
                            active ? 'gateway-span-lane-row-active' : ''
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          data-timeline-span={row.spanId}
                          onClick={() => selectSpan(row.spanId)}
                        >
                          <div className="gateway-span-tree-lane" aria-hidden>
                            <i
                              className={`gateway-span-tree-bar ${barClass}`}
                              style={{
                                insetInlineStart: `${left}%`,
                                width: `${Math.min(100 - left, width)}%`
                              }}
                            />
                          </div>
                        </ControlButton>
                      );
                    })}
                  </div>
                )
              },
              {
                key: 'gantt',
                label: '甘特',
                forceRender: true,
                children: (
                  <div className="gateway-trace-gantt-chart">
                    <SpanWaterfallChart
                      activeId={activeId}
                      onSelect={selectSpan}
                      rows={rows}
                      totalMs={totalMs}
                    />
                  </div>
                )
              }
            ]}
          />
        </Col>
        <Col xs={24} lg={7}>
          {selected ? (
            <SpanDetailCard span={selected} onOpenSpan={onOpenSpan} />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择 Span 查看详情" />
          )}
        </Col>
      </Row>
    </ProCard>
  );
}

function SpanDetailCard({
  span,
  onOpenSpan
}: {
  span: GatewayRequestTraceSpan;
  onOpenSpan?: (spanId: string) => void;
}) {
  const tone = stageTone(span.status);
  const hasCost = Boolean(span.costCents);
  const hasTokens = Boolean(span.totalTokens);
  return (
    <div className="gateway-trace-span-detail">
      <Flex align="center" gap={8} wrap className="gateway-trace-span-detail-head">
        <Text strong>{spanDisplayName(span)}</Text>
        <Tag color={spanKindTagColor(span.kind)} variant="filled">
          {spanKindLabel(span.kind)}
        </Tag>
        <Tag color={spanStatusTagColor(tone)} variant="filled">
          {stageStatusLabel(span.status)}
        </Tag>
        {onOpenSpan ? (
          <Button type="link" size="small" onClick={() => onOpenSpan(span.spanId)}>
            独立页打开
          </Button>
        ) : null}
      </Flex>
      <Row gutter={[12, 12]} className="gateway-trace-span-detail-metrics">
        <Col xs={24} sm={8}>
          <Statistic
            className="gateway-trace-span-stat"
            title="耗时"
            value={formatMillisecondsAsSeconds(span.durationMs)}
          />
        </Col>
        {hasTokens ? (
          <Col xs={24} sm={8}>
            <Statistic
              className="gateway-trace-span-stat"
              title="Token"
              value={formatTokens(span.totalTokens ?? 0)}
            />
          </Col>
        ) : null}
        {hasCost ? (
          <Col xs={24} sm={8}>
            <Statistic
              className="gateway-trace-span-stat"
              title="费用"
              value={formatTraceCost(span.costCents ?? 0, span.costCurrency || 'UNKNOWN')}
            />
          </Col>
        ) : null}
      </Row>
      <Tabs
        size="small"
        className="gateway-trace-span-detail-tabs"
        items={[
          {
            key: 'attributes',
            label: '属性',
            children: <SpanAttributesPanel span={span} />
          },
          {
            key: 'io',
            label: '出入',
            children: <SpanIOPanel span={span} />
          },
          {
            key: 'raw',
            label: '原始',
            children: <JsonPreview value={span} />
          }
        ]}
      />
    </div>
  );
}

function SpanAttributesPanel({ span }: { span: GatewayRequestTraceSpan }) {
  return (
    <DataProDescriptions>
      <DataProDescriptions.Item label="类型">
        <Tag color={spanKindTagColor(span.kind)} variant="filled">
          {spanKindLabel(span.kind)}
        </Tag>
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="状态">
        <Tag color={spanStatusTagColor(stageTone(span.status))} variant="filled">
          {stageStatusLabel(span.status)}
        </Tag>
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="耗时">
        {formatMillisecondsAsSeconds(span.durationMs)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="时间">
        {formatSpanTime(span.startedAt)} – {formatSpanTime(span.endedAt)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="Span ID">
        {copyableRecordValue(span.spanId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="Trace ID">
        {copyableRecordValue(span.traceId)}
      </DataProDescriptions.Item>
      <DataProDescriptions.Item label="父 Span ID">
        {copyableRecordValue(span.parentSpanId)}
      </DataProDescriptions.Item>
      {span.promptTokens ? (
        <DataProDescriptions.Item label="Prompt Token">
          {formatTokens(span.promptTokens)}
        </DataProDescriptions.Item>
      ) : null}
      {span.completionTokens ? (
        <DataProDescriptions.Item label="Completion Token">
          {formatTokens(span.completionTokens)}
        </DataProDescriptions.Item>
      ) : null}
      {span.totalTokens ? (
        <DataProDescriptions.Item label="Token">
          {formatTokens(span.totalTokens)}
        </DataProDescriptions.Item>
      ) : null}
      {span.costCents ? (
        <DataProDescriptions.Item label="费用">
          {formatTraceCost(span.costCents, span.costCurrency || 'UNKNOWN')}
        </DataProDescriptions.Item>
      ) : null}
      {span.errorReason ? (
        <DataProDescriptions.Item label="错误原因">{span.errorReason}</DataProDescriptions.Item>
      ) : null}
      {span.errorMessage ? (
        <DataProDescriptions.Item label="错误信息" span={1}>
          {span.errorMessage}
        </DataProDescriptions.Item>
      ) : null}
      {span.message ? (
        <DataProDescriptions.Item label="消息" span={1}>
          {span.message}
        </DataProDescriptions.Item>
      ) : null}
    </DataProDescriptions>
  );
}

function SpanIOPanel({ span }: { span: GatewayRequestTraceSpan }) {
  const modelDetails = span.kind === 'llm' ? <ModelSpanDetails span={span} /> : null;
  if (modelDetails) return modelDetails;
  const attributes = span.attributes ?? {};
  const interesting = Object.entries(attributes).filter(([key, value]) => {
    if (!hasMeaningfulSnapshot(value)) return false;
    const normalized = key.toLowerCase();
    return (
      normalized.includes('request') ||
      normalized.includes('response') ||
      normalized.includes('input') ||
      normalized.includes('output') ||
      normalized.includes('argument') ||
      normalized.includes('result')
    );
  });
  if (interesting.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该 Span 无出入快照" />;
  }
  return (
    <DataProDescriptions column={1} size="small">
      {interesting.map(([key, value]) => (
        <DataProDescriptions.Item key={key} label={key}>
          {typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? (
            String(value)
          ) : (
            <JsonPreview value={value} />
          )}
        </DataProDescriptions.Item>
      ))}
    </DataProDescriptions>
  );
}

function SpanWaterfallChart({
  activeId,
  onSelect,
  rows,
  totalMs
}: {
  activeId?: string;
  onSelect: (spanId: string) => void;
  rows: SpanGanttRow[];
  totalMs: number;
}) {
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div
      aria-label="Trace Span 甘特图"
      className="gateway-span-waterfall"
      data-color-field="statusTone"
      data-testid="span-gantt-chart"
      data-x-field="spanKey"
      data-y-field='["startMs","endMs"]'
      role="img"
    >
      <div className="gateway-span-waterfall-axis" aria-hidden>
        <span />
        <div>
          {ticks.map((tick) => (
            <span key={tick} style={{ insetInlineStart: `${tick * 100}%` }}>
              {formatWaterfallTick(totalMs * tick)}
            </span>
          ))}
        </div>
      </div>
      {rows.map((row) => {
        const left = Math.min(100, Math.max(0, (row.startMs / totalMs) * 100));
        const width = Math.max(0.8, ((row.endMs - row.startMs) / totalMs) * 100);
        return (
          <ControlButton
            key={row.spanKey}
            className={[
              'gateway-span-waterfall-row',
              row.spanId === activeId ? 'gateway-span-waterfall-row-active' : ''
            ]
              .filter(Boolean)
              .join(' ')}
            data-gantt-span={row.spanId}
            data-range={`${row.startMs}:${row.endMs}`}
            onClick={() => onSelect(row.spanId)}
            title={`${row.spanLabel.trim()} · ${formatMillisecondsAsSeconds(row.durationMs)} · +${Math.round(row.offsetMs)}ms`}
            htmlType="button"
          >
            <span
              className="gateway-span-waterfall-label"
              style={{ paddingInlineStart: `${row.depth * 12}px` }}
            >
              {row.spanLabel.trim()}
            </span>
            <span className="gateway-span-waterfall-lane">
              <i
                className={`gateway-span-waterfall-bar gateway-span-waterfall-bar-${row.statusTone}`}
                style={{ insetInlineStart: `${left}%`, width: `${Math.min(100 - left, width)}%` }}
              />
            </span>
          </ControlButton>
        );
      })}
    </div>
  );
}

function StageTimeline({ stages }: { stages: NonNullable<GatewayRequestTrace['stageEvents']> }) {
  const totalMs = stages.reduce((total, stage) => total + Math.max(stage.latencyMs || 0, 0), 0);

  return (
    <div className="gateway-trace-stage-timeline" aria-label="请求阶段时间线">
      <Timeline
        className="gateway-stage-timeline"
        items={stages.map((stage, index) => {
          const tone = stageTone(stage.status);
          const share =
            totalMs > 0
              ? Math.min(
                  100,
                  Math.max(1, Math.round((Math.max(stage.latencyMs || 0, 0) / totalMs) * 100))
                )
              : 0;
          return {
            key: `${stage.stage}-${stage.at}-${index}`,
            color: stageTimelineColor(tone),
            content: (
              <div className="gateway-stage-timeline-item">
                <Flex gap={8} wrap align="center">
                  <Text strong>{stage.stage}</Text>
                  <Tag color={spanStatusTagColor(tone)} variant="filled">
                    {stageStatusLabel(stage.status)}
                  </Tag>
                  <Text type="secondary">{formatMillisecondsAsSeconds(stage.latencyMs)}</Text>
                </Flex>
                <Text type="secondary">{formatDateTime(stage.at)}</Text>
                {stage.message ? <Text type="secondary">{stage.message}</Text> : null}
                {share > 0 ? (
                  <div className="gateway-stage-timeline-rail" aria-hidden>
                    <i style={{ width: `${share}%` }} />
                  </div>
                ) : null}
              </div>
            )
          };
        })}
      />
      <Text type="secondary">累计 {formatMillisecondsAsSeconds(totalMs)}（历史阶段事件）</Text>
    </div>
  );
}

function ModelSpanDetails({ span }: { span: GatewayRequestTraceSpan }) {
  const attributes = span.attributes ?? {};
  const request = recordFromSnapshot(attributes.modelRequest);
  const response = recordFromSnapshot(attributes.modelResponse);
  const requestItems = modelRequestItems(request);
  const responseItems = modelResponseItems(response);
  if (requestItems.length === 0 && responseItems.length === 0) return null;
  return (
    <div className="gateway-model-span-detail">
      {requestItems.length > 0 ? (
        <DataProDescriptions column={1} size="small" title="模型请求">
          {requestItems.map(([label, value]) => (
            <DataProDescriptions.Item key={label} label={label}>
              {value}
            </DataProDescriptions.Item>
          ))}
        </DataProDescriptions>
      ) : null}
      {responseItems.length > 0 ? (
        <DataProDescriptions column={1} size="small" title="模型响应">
          {responseItems.map(([label, value]) => (
            <DataProDescriptions.Item key={label} label={label}>
              {value}
            </DataProDescriptions.Item>
          ))}
        </DataProDescriptions>
      ) : null}
    </div>
  );
}

function JsonPreview({ value }: { value: unknown }) {
  const text = JSON.stringify(value ?? {}, null, 2);
  return (
    <div className="gateway-json-preview-shell">
      <Flex justify="space-between" align="center" className="gateway-json-preview-toolbar">
        <Text type="secondary">JSON</Text>
        <Text copyable={{ text }} type="secondary">
          复制
        </Text>
      </Flex>
      <pre className="gateway-json-preview">{text}</pre>
    </div>
  );
}

function mergeLLMPayloads(
  previous: GatewayLLMPayload[],
  incoming: GatewayLLMPayload[]
): GatewayLLMPayload[] {
  const byId = new Map<number, GatewayLLMPayload>();
  previous.forEach((payload) => byId.set(payload.id, payload));
  incoming.forEach((payload) => byId.set(payload.id, payload));
  return Array.from(byId.values()).sort((left, right) => left.id - right.id);
}

function decodeLLMPayload(payload: GatewayLLMPayload): {
  bytes?: Uint8Array;
  text?: string;
  formattedJSON?: string;
  lengthMismatch?: boolean;
  error?: string;
} {
  let bytes: Uint8Array;
  try {
    const binary = window.atob(payload.payloadBase64);
    bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : '未知解码错误' };
  }

  let text: string | undefined;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = undefined;
  }

  let formattedJSON: string | undefined;
  if (text !== undefined) {
    try {
      formattedJSON = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      formattedJSON = undefined;
    }
  }

  return {
    bytes,
    text,
    formattedJSON,
    lengthMismatch: bytes.byteLength !== payload.byteLength
  };
}

function downloadLLMPayload(requestId: string, payload: GatewayLLMPayload, bytes: Uint8Array) {
  const exactBuffer = new Uint8Array(bytes.byteLength);
  exactBuffer.set(bytes);
  const blob = new Blob([exactBuffer.buffer], {
    type: payload.mediaType || 'application/octet-stream'
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${requestId}-${payload.kind}-${payload.sequence}${payloadFileExtension(payload.mediaType)}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function payloadFileExtension(mediaType: string) {
  const normalized = mediaType.split(';', 1)[0]?.trim().toLowerCase();
  if (normalized === 'application/json') return '.json';
  if (normalized === 'text/event-stream') return '.sse';
  if (normalized?.startsWith('text/')) return '.txt';
  return '.bin';
}

function formatByteCount(value: number) {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
}

function llmCaptureStatusLabel(status: GatewayLLMCaptureSummary['status']) {
  switch (status) {
    case 'complete':
      return '完整';
    case 'pending':
      return '采集中';
    case 'failed':
      return '不完整';
    default:
      return '未采集';
  }
}

function llmPayloadKindLabel(kind: GatewayLLMPayload['kind'] | string) {
  switch (kind) {
    case 'llm_request':
      return '请求';
    case 'llm_response':
      return '响应';
    default:
      return kind || '载荷';
  }
}

function isEventStreamMedia(mediaType?: string) {
  return (mediaType || '').toLowerCase().includes('text/event-stream');
}

function parseSSEFrames(text: string): Array<{ event?: string; id?: string; data: string }> {
  const frames: Array<{ event?: string; id?: string; data: string }> = [];
  for (const chunk of text.split(/\r?\n\r?\n/)) {
    const lines = chunk.split(/\r?\n/).filter((line) => line.length > 0);
    if (lines.length === 0) continue;
    let event: string | undefined;
    let id: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('id:')) id = line.slice(3).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (!event && !id && dataLines.length === 0) continue;
    frames.push({ event, id, data: dataLines.join('\n') });
  }
  return frames.slice(0, 40);
}

function llmCaptureStatusColor(status: GatewayLLMCaptureSummary['status']) {
  switch (status) {
    case 'complete':
      return 'success';
    case 'pending':
      return 'processing';
    case 'failed':
      return 'warning';
    default:
      return 'default';
  }
}

function buildSpanGantt(spans: GatewayRequestTraceSpan[]) {
  const flat: Array<{ span: GatewayRequestTraceSpan; depth: number }> = [];
  const walk = (nodes: SpanTreeNode[], depth: number) => {
    nodes.forEach((node) => {
      flat.push({ span: node.span, depth });
      if (node.children.length) walk(node.children, depth + 1);
    });
  };
  walk(buildSpanTree(spans), 0);

  const timed = flat.map(({ span, depth }) => {
    const start = Date.parse(span.startedAt);
    const endFromField = span.endedAt ? Date.parse(span.endedAt) : Number.NaN;
    const durationMs = Math.max(
      0,
      Number.isFinite(span.durationMs) ? span.durationMs : 0,
      Number.isFinite(endFromField) && Number.isFinite(start) ? endFromField - start : 0
    );
    const end = Number.isFinite(endFromField)
      ? endFromField
      : Number.isFinite(start)
        ? start + durationMs
        : Number.NaN;
    return { span, depth, start, end, durationMs: Math.max(durationMs, 1) };
  });

  const validStarts = timed.map((item) => item.start).filter((value) => Number.isFinite(value));
  const validEnds = timed.map((item) => item.end).filter((value) => Number.isFinite(value));
  const origin = validStarts.length ? Math.min(...validStarts) : 0;
  const horizon = validEnds.length ? Math.max(...validEnds) : origin + 1;
  const totalMs = Math.max(horizon - origin, 1);
  const childCountByParent = new Map<string, number>();
  timed.forEach((item) => {
    const parentId = item.span.parentSpanId;
    if (!parentId) return;
    childCountByParent.set(parentId, (childCountByParent.get(parentId) ?? 0) + 1);
  });

  const rows: SpanGanttRow[] = timed.map((item, index) => {
    const offsetMs = Number.isFinite(item.start) ? Math.max(0, item.start - origin) : 0;
    const endMs = Math.min(totalMs, offsetMs + item.durationMs);
    return {
      span: item.span,
      depth: item.depth,
      childCount: childCountByParent.get(item.span.spanId) ?? 0,
      offsetMs,
      durationMs: item.durationMs,
      startMs: offsetMs,
      endMs: Math.max(offsetMs + 1, endMs),
      spanId: item.span.spanId,
      spanKey: `${index}-${item.span.spanId}`,
      spanLabel: `${'　'.repeat(item.depth)}${spanDisplayName(item.span)}`,
      statusTone: stageTone(item.span.status)
    };
  });

  return { rows, totalMs };
}

function filterExpandedTreeRows(rows: SpanGanttRow[], expanded: Set<string>): SpanGanttRow[] {
  const byId = new Map(rows.map((row) => [row.spanId, row]));
  return rows.filter((row) => {
    let parentId = row.span.parentSpanId;
    while (parentId) {
      const parent = byId.get(parentId);
      if (!parent) break;
      if (!expanded.has(parentId)) return false;
      parentId = parent.span.parentSpanId;
    }
    return true;
  });
}

function formatWaterfallTick(ms: number) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 1000)}s`;
}

function stageTimelineColor(tone: string) {
  if (tone === 'ok') return 'green';
  if (tone === 'failed') return 'red';
  if (tone === 'warning') return 'orange';
  return 'blue';
}

function stageTone(status: string) {
  const normalized = status.toLowerCase();
  if (
    normalized === 'ok' ||
    normalized === 'succeeded' ||
    normalized === 'succeeded_degraded' ||
    normalized === 'success'
  ) {
    return 'ok';
  }
  if (normalized === 'failed' || normalized === 'blocked' || normalized === 'error')
    return 'failed';
  if (normalized === 'warning') return 'warning';
  return 'neutral';
}

function spanStatusTagColor(tone: string) {
  if (tone === 'ok') return 'success';
  if (tone === 'failed') return 'error';
  if (tone === 'warning') return 'warning';
  return 'default';
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString(interfaceLocale(), { hour12: false });
}

function formatSpanTime(value?: string) {
  if (!value) return '-';
  return new Date(value).toLocaleTimeString(interfaceLocale(), {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function recordFromSnapshot(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function resolveRoutingAttempts(route: GatewayRouteDecision): GatewayRoutingAttempt[] {
  const attempts = route.routingAttempts ?? route.attempts ?? [];
  return [...attempts].sort(
    (left, right) =>
      Number(left.order ?? left.attempt ?? 0) - Number(right.order ?? right.attempt ?? 0)
  );
}

function resolveTraceRouteEdge(
  route: GatewayRouteDecision,
  attempts: GatewayRoutingAttempt[]
): {
  ingressProtocol?: string;
  upstreamProtocol?: string;
  strategy?: string;
  requestedProtocol?: string;
  protocolMode?: string;
} {
  const directIngress = normalizeProtocolRouteProtocol(route.ingressProtocol);
  const directUpstream = normalizeProtocolRouteProtocol(route.upstreamProtocol);
  if (directIngress && directUpstream && route.strategy) {
    return {
      ingressProtocol: directIngress,
      upstreamProtocol: directUpstream,
      strategy: route.strategy,
      requestedProtocol: route.requestedProtocol,
      protocolMode: route.protocolMode
    };
  }
  const selected =
    [...attempts]
      .reverse()
      .find(
        (attempt) =>
          attempt.forwarded ||
          attempt.outcome === 'selected' ||
          attempt.outcome === 'succeeded' ||
          attempt.outcome === 'forwarded'
      ) ?? attempts[attempts.length - 1];
  const ingressProtocol =
    directIngress ??
    normalizeProtocolRouteProtocol(selected?.ingressProtocol ?? route.requestedProtocol);
  const upstreamProtocol =
    directUpstream ?? normalizeProtocolRouteProtocol(selected?.upstreamProtocol);
  const strategy =
    route.strategy ??
    selected?.strategy ??
    inferTraceRouteStrategy(
      ingressProtocol,
      upstreamProtocol,
      route.protocolMode ?? selected?.protocolMode
    );
  return {
    ingressProtocol,
    upstreamProtocol,
    strategy,
    requestedProtocol: route.requestedProtocol,
    protocolMode: route.protocolMode ?? selected?.protocolMode
  };
}

function inferTraceRouteStrategy(
  ingressProtocol?: string,
  upstreamProtocol?: string,
  protocolMode?: string
): string | undefined {
  if (protocolMode === 'native_passthrough' || protocolMode === 'native') return 'native';
  if (protocolMode === 'translated' || protocolMode === 'pass') return 'pass';
  if (ingressProtocol && upstreamProtocol) {
    return ingressProtocol === upstreamProtocol ? 'native' : 'pass';
  }
  return undefined;
}

/** Map the selected route edge to the actual call outcome for graph coloring. */
function resolveTraceRouteCallVerification(
  trace: GatewayRequestTrace,
  attempts: GatewayRoutingAttempt[],
  resolvedRoute: {
    ingressProtocol?: string;
    upstreamProtocol?: string;
    strategy?: string;
  }
): ProtocolRouteEdgeVerifyView | null {
  const ingress = normalizeProtocolRouteProtocol(resolvedRoute.ingressProtocol);
  const upstream = normalizeProtocolRouteProtocol(resolvedRoute.upstreamProtocol);
  if (!ingress || !upstream || !resolvedRoute.strategy) return null;

  const matchesRoute = (attempt: GatewayRoutingAttempt) => {
    const attemptIngress =
      normalizeProtocolRouteProtocol(attempt.ingressProtocol) ?? attempt.ingressProtocol;
    const attemptUpstream =
      normalizeProtocolRouteProtocol(attempt.upstreamProtocol) ?? attempt.upstreamProtocol;
    return (
      (!attemptIngress || attemptIngress === ingress) &&
      (!attemptUpstream || attemptUpstream === upstream)
    );
  };

  const channel =
    [...attempts]
      .reverse()
      .find((attempt) => attempt.phase === 'channel' && matchesRoute(attempt)) ??
    [...attempts].reverse().find((attempt) => attempt.phase === 'channel');

  if (channel) {
    if (channel.outcome === 'failed' || channel.outcome === 'rejected') {
      return {
        ingressProtocol: ingress,
        upstreamProtocol: upstream,
        strategy: resolvedRoute.strategy,
        status: 'failed',
        code: channel.reason || channel.outcome,
        message: channel.reason || '通道调用失败'
      };
    }
    if (
      channel.outcome === 'selected' ||
      channel.outcome === 'succeeded' ||
      channel.outcome === 'forwarded'
    ) {
      return {
        ingressProtocol: ingress,
        upstreamProtocol: upstream,
        strategy: resolvedRoute.strategy,
        status: 'ok',
        code: channel.reason || channel.outcome,
        message: '通道调用成功'
      };
    }
    if (channel.outcome === 'skipped' || channel.outcome === 'not_forwarded') {
      return {
        ingressProtocol: ingress,
        upstreamProtocol: upstream,
        strategy: resolvedRoute.strategy,
        status: 'failed',
        code: channel.reason || channel.outcome,
        message: '通道未转发'
      };
    }
  }

  if (trace.status === 'failed' || trace.status === 'cancelled') {
    return {
      ingressProtocol: ingress,
      upstreamProtocol: upstream,
      strategy: resolvedRoute.strategy,
      status: 'failed',
      code: trace.errorReason || trace.status,
      message: trace.errorMessage || '请求失败'
    };
  }
  if (trace.status === 'succeeded') {
    return {
      ingressProtocol: ingress,
      upstreamProtocol: upstream,
      strategy: resolvedRoute.strategy,
      status: 'ok',
      code: 'succeeded',
      message: '请求成功'
    };
  }
  return null;
}

function attemptOutcomeLabel(outcome?: string, phase?: string) {
  if (!outcome?.trim()) return '尝试';
  if (outcome === 'selected' || outcome === 'forwarded' || outcome === 'succeeded') {
    return phase === 'channel' ? '已调用' : '已选中';
  }
  if (outcome === 'failed') return '失败';
  if (outcome === 'rejected') return '未选中';
  if (outcome === 'skipped' || outcome === 'not_forwarded') return '未转发';
  return outcome;
}

function attemptOutcomeColor(outcome?: string): 'green' | 'red' | 'gray' {
  if (outcome === 'selected' || outcome === 'forwarded' || outcome === 'succeeded') return 'green';
  if (
    outcome === 'rejected' ||
    outcome === 'failed' ||
    outcome === 'skipped' ||
    outcome === 'not_forwarded'
  ) {
    return 'red';
  }
  return 'gray';
}

function recordValue(value?: string | null) {
  return value?.trim() || '—';
}

function copyableRecordValue(value?: string | null) {
  const normalized = value?.trim();
  return normalized ? <Text copyable={{ text: normalized }}>{normalized}</Text> : '—';
}

function recordCodeValue(label: string, code?: string | null) {
  const normalized = code?.trim();
  if (!normalized || normalized === label) return label;
  return (
    <Space size={4} wrap>
      <Text>{label}</Text>
      <Text type="secondary">{normalized}</Text>
    </Space>
  );
}

function modelRequestItems(request: Record<string, unknown>): Array<[string, string]> {
  return protocolRequestItems(request);
}

function modelResponseItems(response: Record<string, unknown>): Array<[string, string]> {
  return protocolResponseItems(response);
}

function protocolRequestItems(
  request: Record<string, unknown>,
  trace?: GatewayRequestTrace
): Array<[string, string]> {
  return compactSummaryItems([
    [
      '模型',
      stringSummary(snapshotField(request, 'platformModel', 'platform_model')) ||
        stringSummary(snapshotField(request, 'requestedModel', 'requested_model')) ||
        stringSummary(trace?.platformModel)
    ],
    [
      '上游',
      stringSummary(snapshotField(request, 'upstreamModel', 'upstream_model')) ||
        stringSummary(trace?.upstreamModel)
    ],
    ['供应商', stringSummary(snapshotField(request, 'provider')) || stringSummary(trace?.provider)],
    [
      '模式',
      booleanSummary(snapshotField(request, 'streaming'), '流式', '普通') ||
        (trace ? (trace.streaming ? '流式' : '普通') : undefined)
    ],
    ['操作', stringSummary(snapshotField(request, 'operation')) || stringSummary(trace?.operation)],
    ['消息', numberSummary(snapshotField(request, 'messageCount', 'message_count'))],
    ['工具', numberSummary(snapshotField(request, 'toolCount', 'tool_count'))],
    ['温度', numberSummary(snapshotField(request, 'temperature'))],
    ['top_p', numberSummary(snapshotField(request, 'topP', 'top_p'))],
    ['max_tokens', numberSummary(snapshotField(request, 'maxTokens', 'max_tokens'))]
  ]);
}

function protocolResponseItems(
  response: Record<string, unknown>,
  trace?: GatewayRequestTrace
): Array<[string, string]> {
  return compactSummaryItems([
    [
      '状态',
      numberSummary(snapshotField(response, 'statusCode', 'status_code')) ||
        (trace?.statusCode ? String(trace.statusCode) : undefined)
    ],
    ['结束', stringSummary(snapshotField(response, 'finishReason', 'finish_reason'))],
    [
      '首包',
      millisecondsSummary(snapshotField(response, 'firstChunkLatencyMs', 'first_chunk_latency_ms'))
    ],
    [
      '首字',
      millisecondsSummary(
        snapshotField(response, 'firstContentLatencyMs', 'first_content_latency_ms')
      )
    ],
    ['事件', numberSummary(snapshotField(response, 'streamEventCount', 'stream_event_count'))],
    [
      '推理事件',
      numberSummary(snapshotField(response, 'reasoningEventCount', 'reasoning_event_count'))
    ],
    [
      '可见事件',
      numberSummary(snapshotField(response, 'contentEventCount', 'content_event_count'))
    ],
    [
      '可见输出',
      booleanSummary(
        snapshotField(response, 'hasVisibleContent', 'has_visible_content'),
        '有',
        '无'
      )
    ]
  ]);
}

function snapshotField(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') {
      return record[key];
    }
  }
  return undefined;
}

function compactSummaryItems(items: Array<[string, string | undefined]>): Array<[string, string]> {
  return items.filter((item): item is [string, string] => Boolean(item[1]));
}

function stringSummary(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.length > 36 ? `${text.slice(0, 36)}...` : text;
}

function numberSummary(value: unknown, suffix = '') {
  if (typeof value === 'number' && Number.isFinite(value)) return `${value}${suffix}`;
  if (typeof value === 'string' && value.trim() !== '') return `${value}${suffix}`;
  return undefined;
}

function millisecondsSummary(value: unknown) {
  const numeric = numericValue(value);
  return numeric === undefined ? undefined : formatMillisecondsAsSeconds(numeric);
}

function booleanSummary(value: unknown, truthy: string, falsy: string) {
  if (typeof value !== 'boolean') return undefined;
  return value ? truthy : falsy;
}

function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function agentContextSummaryItems(
  trace: GatewayRequestTrace,
  request: Record<string, unknown>
): Array<[string, string]> {
  const rootAttributes =
    trace.spans?.find((span) => !span.parentSpanId)?.attributes ??
    trace.spans?.[0]?.attributes ??
    {};
  const nestedContext = recordFromSnapshot(rootAttributes.agentContext);
  const mode =
    snapshotField(request, 'agentMode', 'agent_mode') ??
    nestedContext.agentMode ??
    rootAttributes.mode;
  const plugins =
    snapshotField(request, 'pluginNames', 'plugin_names', 'plugins') ??
    nestedContext.pluginNames ??
    rootAttributes.plugins;
  const skills =
    snapshotField(request, 'skillNames', 'skill_names', 'skills') ??
    nestedContext.skillNames ??
    rootAttributes.skills;
  const tools =
    snapshotField(request, 'toolNames', 'tool_names', 'tools') ?? nestedContext.toolNames;
  return compactSummaryItems([
    ['模式', agentModeLabel(mode)],
    ['插件', stringListSummary(plugins)],
    ['技能', stringListSummary(skills)],
    ['声明工具', stringListSummary(tools)]
  ]);
}

function agentModeLabel(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  switch (value.trim().toLowerCase()) {
    case 'agent':
      return 'Agent 模式';
    case 'chat':
      return '对话模式';
    default:
      return '自定义模式';
  }
}

function stringListSummary(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const names = value
    .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .map((item) => item.trim());
  if (names.length === 0) return undefined;
  const visible = names.slice(0, 5).join('、');
  return names.length > 5 ? `${visible} 等 ${names.length} 项` : visible;
}

function traceErrorPresentation(reason?: string, message?: string) {
  switch (reason?.toLowerCase()) {
    case 'provider_unavailable':
      return {
        title: '模型供应商暂时不可用',
        description: '请求未能从选定的模型供应商获得有效结果，请检查路由和供应商状态。'
      };
    case 'quota_exceeded':
      return { title: '可用配额不足', description: '该请求在配额预留阶段被拒绝。' };
    case 'rate_limited':
      return { title: '请求频率过高', description: '网关或模型供应商触发了限流保护。' };
    case 'no_authorized_route':
      return { title: '没有可用的授权路由', description: '当前用户和模型没有可执行的供应商出口。' };
    case 'invalid_request':
      return { title: '请求参数校验失败', description: '请求格式或参数不符合当前模型协议要求。' };
    case 'unauthenticated':
      return { title: '身份认证失败', description: '网关未能确认本次请求的有效身份。' };
    case 'forbidden':
      return { title: '请求未获授权', description: '当前身份无权调用该端点或模型。' };
    case 'timeout':
      return { title: '请求处理超时', description: '请求未能在限定时间内完成。' };
    case 'cancelled':
    case 'canceled':
      return { title: '请求已取消', description: '调用方在请求完成前中止了连接。' };
    default:
      return {
        title: reason || '请求处理失败',
        description: message || '请结合失败阶段和 Trace Span 继续排查。'
      };
  }
}

function hasMeaningfulSnapshot(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function formatTraceLatency(trace: GatewayRequestTrace) {
  if (trace.latencyMs > 0) return formatMillisecondsAsSeconds(trace.latencyMs);
  if (!trace.completedAt) return '耗时未记录';
  const elapsedMs = new Date(trace.completedAt).getTime() - new Date(trace.createdAt).getTime();
  return elapsedMs > 0 ? formatMillisecondsAsSeconds(elapsedMs) : '耗时未记录';
}

function formatTraceCost(costCents: number, currency: GatewayRequestTrace['costCurrency']) {
  if (currency === 'CNY' || currency === 'USD') {
    return formatCostByCurrency([{ currency, costCents }], costCents);
  }
  if (!costCents) return '币种未记录';
  return `币种未记录 · ${costCents.toLocaleString(interfaceLocale())} 个最小单位`;
}

function spanDisplayName(span: GatewayRequestTraceSpan) {
  const attributes = span.attributes ?? {};
  const toolName = typeof attributes.toolName === 'string' ? attributes.toolName.trim() : '';
  if (span.kind === 'tool' && toolName) return toolName;
  if (span.name === 'gateway.request' && span.kind === 'server') return '网关请求';
  if (span.name === 'model.inference') return '模型推理';
  return span.name;
}

function traceStatusColor(trace: GatewayRequestTrace) {
  if (trace.status === 'failed' || trace.statusCode >= 400) return 'red';
  if (trace.status === 'succeeded' || (trace.statusCode >= 200 && trace.statusCode < 300)) {
    return 'green';
  }
  return 'processing';
}

function traceStatusLabel(trace: GatewayRequestTrace) {
  if (trace.status === 'failed' || trace.statusCode >= 400) return '失败';
  if (trace.status === 'succeeded' || (trace.statusCode >= 200 && trace.statusCode < 300)) {
    return '成功';
  }
  return trace.status ? stageStatusLabel(trace.status) : '处理中';
}

/** Failed traces may deep-link to model config for remediation; success paths stay copy-only. */
export function failedTraceModelConfigPath(tenantId: string, trace: GatewayRequestTrace) {
  if (!tenantId.trim()) return undefined;
  const failed = trace.status === 'failed' || trace.statusCode >= 400;
  if (!failed) return undefined;
  const catalogId = trace.modelCatalogId?.trim();
  if (!catalogId) return undefined;
  return modelDetailPath(tenantId, catalogId);
}

function stageStatusLabel(status?: string) {
  const normalized = status?.toLowerCase();
  switch (normalized) {
    case 'ok':
    case 'succeeded':
    case 'succeeded_degraded':
    case 'success':
      return '成功';
    case 'failed':
    case 'error':
      return '失败';
    case 'blocked':
      return '阻断';
    case 'warning':
      return '告警';
    case 'running':
    case 'processing':
    case 'started':
    case 'pending':
      return '处理中';
    case 'queued':
      return '排队中';
    default:
      return status || '未知状态';
  }
}

function userIdentity(trace: GatewayRequestTrace) {
  const displayName = trace.userDisplayName?.trim();
  const email = trace.userEmail?.trim();
  const userId = trace.userId?.trim();
  const fallback = '账号信息未同步';
  return {
    name: displayName || email || fallback,
    secondary:
      email && email !== displayName ? email : userId ? `用户 ID ${shortId(userId)}` : fallback,
    copyValue: email || userId
  };
}

function TraceStatisticsSummary({
  statistics,
  loading
}: {
  statistics?: GatewayRequestTraceStatistics;
  loading: boolean;
}) {
  const totals = statistics?.totals;
  const cards = [
    {
      key: 'requests',
      title: '请求数',
      value: totals ? totals.requestCount : '—',
      formatter: totals
        ? (value: number) => Number(value).toLocaleString(interfaceLocale())
        : undefined
    },
    {
      key: 'success-rate',
      title: '成功率',
      tip: '按已结束请求（成功+失败）计算，不含进行中',
      value: totals ? `${(totals.successRate * 100).toFixed(1)}%` : '—'
    },
    {
      key: 'latency',
      title: '平均耗时',
      value:
        totals && totals.avgLatencyMs > 0 ? formatMillisecondsAsSeconds(totals.avgLatencyMs) : '—'
    },
    {
      key: 'first-chunk',
      title: '平均首包',
      tip: '仅统计流式请求中 >0 的首包耗时',
      value:
        totals && totals.avgFirstChunkLatencyMs > 0
          ? formatMillisecondsAsSeconds(totals.avgFirstChunkLatencyMs)
          : '—'
    },
    {
      key: 'tokens',
      title: 'Token',
      value: totals ? formatTokens(totals.totalTokens) : '—'
    },
    {
      key: 'cost',
      title: '费用',
      value: totals
        ? formatTraceCost(
            totals.costCents,
            totals.costCurrency as GatewayRequestTrace['costCurrency']
          )
        : '—'
    },
    {
      key: 'abnormal',
      title: '异常数',
      tip: '失败、HTTP≥400 或 LLM 捕获失败',
      value: totals ? totals.abnormalCount : '—',
      formatter: totals
        ? (value: number) => Number(value).toLocaleString(interfaceLocale())
        : undefined
    }
  ];

  return (
    <StatisticCard.Group direction="row" className="gateway-trace-stats">
      {cards.map((card) => (
        <StatisticCard
          key={card.key}
          loading={loading && !statistics}
          statistic={{
            title: card.title,
            tip: card.tip,
            value: card.value,
            formatter: card.formatter ? (value) => card.formatter!(Number(value)) : undefined
          }}
        />
      ))}
    </StatisticCard.Group>
  );
}

function TraceStatisticsCharts({
  statistics,
  loading,
  error
}: {
  statistics?: GatewayRequestTraceStatistics;
  loading: boolean;
  error?: boolean;
}) {
  if (error) {
    return (
      <ProCard className="gateway-trace-charts" variant="borderless">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请求趋势暂时无法加载" />
      </ProCard>
    );
  }

  if (loading && !statistics) {
    return (
      <ProCard split="vertical" className="gateway-trace-charts" variant="borderless">
        <ProCard colSpan={16}>
          <div className="gateway-trace-charts-loading">
            <Spin size="small" />
            <Text type="secondary">加载趋势数据</Text>
          </div>
        </ProCard>
        <ProCard colSpan={8}>
          <div className="gateway-trace-charts-loading">
            <Spin size="small" />
          </div>
        </ProCard>
      </ProCard>
    );
  }

  const trend = statistics?.trend ?? [];
  const byStatus = statistics?.byStatus ?? [];
  const hasTrend = trend.some((point) => point.requestCount > 0);
  const hasStatus = byStatus.some((item) => item.count > 0);

  return (
    <ProCard
      split="vertical"
      gutter={[12, 12]}
      className="gateway-trace-charts"
      variant="borderless"
    >
      <ProCard
        colSpan={{ xs: 24, lg: 16 }}
        title="请求趋势"
        variant="borderless"
        className="gateway-trace-chart-card"
      >
        {hasTrend ? (
          <TraceRequestTrendChart items={trend} />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选下暂无请求趋势" />
        )}
      </ProCard>
      <ProCard
        colSpan={{ xs: 24, lg: 8 }}
        title="状态分布"
        variant="borderless"
        className="gateway-trace-chart-card"
      >
        {hasStatus ? (
          <TraceStatusDonutChart items={byStatus} />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选下暂无状态分布" />
        )}
      </ProCard>
    </ProCard>
  );
}

function TraceRequestTrendChart({ items }: { items: GatewayRequestTraceTrendPoint[] }) {
  const themeRevision = useThemeRevision();
  const points = useMemo(() => {
    if (items.length <= 48) return items;
    return items.slice(-48);
  }, [items]);
  const option = useMemo<EChartsCoreOption>(() => {
    const palette = traceChartPalette();
    return {
      aria: {
        enabled: true,
        label: { description: '请求数趋势图，按时间展示成功与失败请求。' }
      },
      color: [palette.blue, palette.green, palette.amber],
      grid: { left: 48, right: 18, top: 40, bottom: 34 },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 8,
        textStyle: { color: palette.muted, fontSize: 12 }
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        formatter: (params: unknown) => {
          const index = Array.isArray(params) ? Number(params[0]?.dataIndex ?? 0) : 0;
          const point = points[index];
          if (!point) return '';
          return [
            formatTraceChartDate(point.bucket),
            `请求数 ${point.requestCount.toLocaleString(interfaceLocale())}`,
            `成功 ${point.succeededCount.toLocaleString(interfaceLocale())}`,
            `失败 ${point.failedCount.toLocaleString(interfaceLocale())}`
          ].join('<br/>');
        }
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: points.map((point) => formatTraceChartDate(point.bucket)),
        axisTick: { show: false },
        axisLabel: { color: palette.muted, fontSize: 11 }
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: palette.muted },
        splitLine: { lineStyle: { color: palette.split } }
      },
      series: [
        {
          name: '请求数',
          type: 'line',
          smooth: true,
          symbolSize: 5,
          lineStyle: { width: 2 },
          areaStyle: { opacity: 0.08 },
          data: points.map((point) => point.requestCount)
        },
        {
          name: '成功',
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { width: 1.5 },
          data: points.map((point) => point.succeededCount)
        },
        {
          name: '失败',
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { width: 1.5 },
          data: points.map((point) => point.failedCount)
        }
      ]
    };
  }, [points, themeRevision]);

  return <TraceEChartsCanvas ariaLabel="请求趋势图" height={240} option={option} />;
}

function TraceStatusDonutChart({ items }: { items: GatewayRequestTraceStatusCount[] }) {
  const themeRevision = useThemeRevision();
  const chartItems = useMemo(() => items.filter((item) => item.count > 0), [items]);
  const option = useMemo<EChartsCoreOption>(() => {
    const palette = traceChartPalette();
    const statusColor = (status: string) => {
      const tone = stageTone(status);
      if (tone === 'ok') return palette.green;
      if (tone === 'failed') return '#ff4d4f';
      if (tone === 'warning') return palette.amber;
      return palette.blue;
    };
    return {
      aria: { enabled: true, label: { description: '请求状态分布环形图。' } },
      color: chartItems.map((item) => statusColor(item.status)),
      tooltip: {
        trigger: 'item',
        confine: true,
        formatter: (params: unknown) => {
          const item = params as { name?: string; value?: number; percent?: number };
          return `${item.name ?? ''}<br/>${Number(item.value ?? 0).toLocaleString(interfaceLocale())} 次（${Number(item.percent ?? 0).toFixed(1)}%）`;
        }
      },
      legend: {
        orient: 'vertical',
        right: 0,
        top: 'middle',
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: palette.muted, fontSize: 12 }
      },
      series: [
        {
          name: '状态',
          type: 'pie',
          radius: ['48%', '72%'],
          center: ['38%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 4, borderColor: '#fff', borderWidth: 2 },
          label: { show: false },
          data: chartItems.map((item) => ({
            name: stageStatusLabel(item.status),
            value: item.count
          }))
        }
      ]
    };
  }, [chartItems, themeRevision]);

  return <TraceEChartsCanvas ariaLabel="请求状态分布图" height={240} option={option} />;
}

const TraceEChartsCanvas = SharedChartCanvas;

function traceChartPalette() {
  const root = resolveThemeStyleRoot();
  const styles = getComputedStyle(root);
  const token = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;
  return {
    blue: token('--keeco-color-primary', '#3264d6'),
    green: token('--keeco-color-success', '#52c41a'),
    amber: token('--keeco-color-warning', '#faad14'),
    muted: token('--keeco-color-text-secondary', 'rgba(0, 0, 0, 0.45)'),
    split: token('--keeco-color-border', '#f0f0f0')
  };
}

function formatTraceChartDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(interfaceLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function TraceStageChain({ stages }: { stages: NonNullable<GatewayRequestTrace['stageEvents']> }) {
  return (
    <Steps
      size="small"
      current={Math.max(0, stages.length - 1)}
      items={stages.map((stage, index) => {
        const tone = stageTone(stage.status);
        return {
          key: `${stage.stage}-${stage.at}-${index}`,
          title: stage.stage,
          content: `${stageStatusLabel(stage.status)} · ${formatMillisecondsAsSeconds(stage.latencyMs)}`,
          status:
            tone === 'failed'
              ? 'error'
              : tone === 'warning'
                ? 'wait'
                : index === stages.length - 1
                  ? 'process'
                  : 'finish'
        };
      })}
    />
  );
}

const callerTypeOptions = [
  { label: '全部调用方', value: 'all' },
  { label: 'KeeCo 原生智能体', value: 'platform' },
  { label: 'TL-Agent', value: 'tl_agent' },
  { label: 'Coding Agent', value: 'coding_agent' },
  { label: 'API', value: 'gateway_api' },
  { label: '自助网关', value: 'self_gateway' }
];

function callerTypeLabel(value?: string) {
  switch (normalizeCallerType(value)) {
    case 'platform':
      return 'KeeCo 原生智能体';
    case 'tl_agent':
      return 'TL-Agent';
    case 'coding_agent':
      return 'Coding Agent';
    case 'gateway_api':
      return 'API';
    case 'self_gateway':
      return '自助网关';
    default:
      return '归因数据异常';
  }
}

function normalizeCallerType(value?: string) {
  const normalized = nonUnknown(value)?.replaceAll('-', '_').toLowerCase();
  switch (normalized) {
    case 'tl_agent':
    case 'tlagent':
    case 'agent_runtime':
    case 'instance_gateway':
      return 'tl_agent';
    case 'coding_agent':
    case 'codingagent':
      return 'coding_agent';
    case 'api_agent':
    case 'api_key':
    case 'gateway':
    case 'gateway_api':
    case 'gatewayapi':
      return 'gateway_api';
    case 'self_gateway':
    case 'selfgateway':
      return 'self_gateway';
    default:
      return normalized;
  }
}

function resolveCallerPresentation(trace: GatewayRequestTrace) {
  const callerType = inferCallerType(trace);
  const label = callerTypeLabel(callerType);
  const id = firstMeaningful(trace.agentId, trace.instanceId, trace.applicationId, trace.clientId);
  const name =
    callerType === 'tl_agent' ? firstMeaningful(trace.agentName, trace.callerName) || label : label;
  const clientApp = [clientApplicationLabel(trace.clientApp), trace.clientVersion?.trim()]
    .filter(Boolean)
    .join(' ');
  const client = uniquePresentationValues(
    callerType === 'self_gateway' ? undefined : trace.clientLabel,
    callerRuntimeLabel(trace.callerRuntime),
    clientApp,
    clientDetectionLabel(trace.clientDetection)
  )
    .filter(
      (value) => ![name, label].some((identity) => value.toLowerCase() === identity.toLowerCase())
    )
    .join(' · ');
  return { id, label, name, client: client || '接入信息未记录' };
}

function clientApplicationLabel(value?: string) {
  switch (nonUnknown(value)?.toLowerCase()) {
    case 'admin':
      return '管理端';
    case 'app':
    case 'employee':
      return '应用';
    case 'claude_code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'roo_code':
      return 'Roo Code';
    case 'openclaw':
      return 'OpenClaw';
    default:
      return nonUnknown(value);
  }
}

function callerRuntimeLabel(value?: string) {
  switch (nonUnknown(value)?.toLowerCase()) {
    case 'builtin_page':
      return '内置页面';
    case 'managed_sandbox':
      return '托管沙箱';
    case 'remote_runtime':
      return '远程运行时';
    case 'external_agent':
      return '外部智能体';
    default:
      return nonUnknown(value);
  }
}

function clientDetectionLabel(value?: string) {
  switch (nonUnknown(value)?.toLowerCase()) {
    case 'explicit_header':
      return '显式标识';
    case 'user_agent':
      return 'User-Agent';
    case 'runtime_identity':
      return '运行时身份';
    default:
      return nonUnknown(value);
  }
}

function uniquePresentationValues(...values: Array<string | undefined>) {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const meaningful = nonUnknown(value);
    if (!meaningful) return [];
    const key = meaningful.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [meaningful];
  });
}

function inferCallerType(trace: GatewayRequestTrace) {
  const explicit = normalizeCallerType(trace.callerType);
  if (explicit) return explicit;
  const kinds = [trace.appKind, trace.clientKind].map((value) => value?.trim().toLowerCase());
  if (kinds.includes('coding_agent') || trace.agentId === 'coding_agent') return 'coding_agent';
  if (
    kinds.includes('aaas_runtime') ||
    kinds.includes('agent_runtime') ||
    kinds.includes('instance_gateway') ||
    (trace.agentId && trace.agentId !== 'api_agent')
  ) {
    return 'tl_agent';
  }
  if (kinds.includes('self_gateway')) return 'self_gateway';
  if (kinds.some((value) => value === 'api_key' || value === 'gateway')) return 'gateway_api';
  return undefined;
}

function firstMeaningful(...values: Array<string | undefined>) {
  for (const value of values) {
    const normalized = nonUnknown(value);
    if (normalized) return normalized;
  }
  return undefined;
}

function nonUnknown(value?: string) {
  const normalized = value?.trim();
  if (!normalized || normalized.toLowerCase() === 'unknown') return undefined;
  return normalized;
}

function gatewayInstanceLabel(value?: string) {
  switch (value) {
    case 'gateway-a':
      return '网关 A';
    case 'gateway-b':
      return '网关 B';
    case 'api':
      return '控制面 API';
    case 'unknown':
      return '实例未知';
    default:
      return value || '实例未知';
  }
}

function spanKindLabel(value?: string) {
  switch (value) {
    case 'agent_request':
      return '请求';
    case 'llm':
      return '模型';
    case 'tool':
      return '工具';
    case 'skill':
      return '技能';
    case 'quota':
      return '配额';
    case 'governance':
      return '治理';
    case 'model_resolution':
      return '模型解析';
    case 'server':
      return '网关';
    default:
      return value || '网关';
  }
}

/** AgentPrism-style category colors mapped onto Ant Design Tag presets. */
function spanKindTagColor(value?: string) {
  switch (value) {
    case 'llm':
      return 'purple';
    case 'tool':
      return 'cyan';
    case 'skill':
      return 'geekblue';
    case 'quota':
      return 'gold';
    case 'governance':
      return 'orange';
    case 'model_resolution':
      return 'blue';
    case 'agent_request':
      return 'processing';
    case 'server':
      return 'default';
    default:
      return 'default';
  }
}

function spanKindBarClass(value?: string) {
  switch (value) {
    case 'llm':
    case 'tool':
    case 'skill':
    case 'quota':
    case 'governance':
    case 'model_resolution':
    case 'agent_request':
    case 'server':
      return value;
    default:
      return 'default';
  }
}

function buildSpanTree(spans: GatewayRequestTraceSpan[]) {
  const nodes = new Map<string, SpanTreeNode>();
  spans.forEach((span) => {
    nodes.set(span.spanId, { span, children: [] });
  });
  const roots: SpanTreeNode[] = [];
  spans.forEach((span) => {
    const node = nodes.get(span.spanId);
    if (!node) return;
    const parent = span.parentSpanId ? nodes.get(span.parentSpanId) : undefined;
    if (parent && parent !== node) {
      parent.children.push(node);
      return;
    }
    roots.push(node);
  });
  if (roots.length === 0 && spans.length > 0) {
    const first = nodes.get(spans[0].spanId);
    if (first) roots.push(first);
  }
  return roots;
}

function shortId(value: string) {
  if (value.length <= 16) return value;
  return `${value.slice(0, 8)}...${value.slice(-6)}`;
}
