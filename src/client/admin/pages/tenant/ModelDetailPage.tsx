import { localizedAsset, assetLocalization } from '@keeco/contracts';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useModelReferenceRevision } from '@keeco/shared/hooks/useCommunityModelHub';
import {
  Alert,
  App,
  Button,
  Form,
  Grid,
  GlobalTagList,
  InlineTabs,
  Modal,
  QueryState,
  Select,
  Space,
  StatusTag,
  Table,
  Typography
} from '@keeco/components/basic';
import { ExternalLink, Pencil } from 'lucide-react';
import { useContext, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  apiProblemCode,
  providersApi,
  type CatalogView,
  type InferencePrice,
  type ModelPriceTier,
  type ModelProtocol,
  type ModelProtocolCapability,
  type ModelSpecView,
  type PriceCurrency,
  type ProtocolRouteEdge,
  type ProtocolRouteGraph,
  type ProtocolRouteGraphVerifyResult,
  type UpdateCatalogRequest
} from '@keeco/shared/api';
import {
  ManagementScopeContext,
  ManagementToolbarContext
} from '@keeco/shared/auth/ManagementScopeContext';
import { modelCatalogPath } from './modelDetailNavigation';
import { useAuth, useCan } from '@keeco/shared/auth';
import { resolveModelProviderLogo } from '@keeco/shared/branding';
import {
  DEFAULT_MODEL_PRICE_DISPLAY_UNIT,
  DEFAULT_MODEL_PRICE_INPUT_UNIT,
  MEDIA_INFERENCE_INTERFACES,
  changedOpenProtocolRoutePairs,
  editedProtocolRouteGraph,
  findModelReference,
  formatModelTokenPrice,
  formatTokenWindow,
  hasOpenProtocolRoute,
  modelPriceFromMinorPer1k,
  normalizeProtocolRouteProtocol,
  openProtocolRouteEdges,
  parseTokenWindow,
  validateProtocolRouteGraph,
  type ModelPriceDisplayUnit
} from '@keeco/shared/domain';
import {
  useCatalog,
  useGrantedCatalogModel,
  useGrants,
  useModelSpecs,
  useProtocolRouteGraph,
  useProviderRoutes,
  useProviders,
  useUpdateCatalog,
  useUpdateProtocolRouteGraph,
  useVerifyProtocolRouteGraph
} from '@keeco/shared/hooks';
import {
  ModelCatalogForm,
  ProPageContainer,
  ProtocolRouteGraphView,
  modelSpecCatalogDefaults,
  protocolRouteGraphEdgesEqual,
  type ModelCatalogFormSection,
  type ModelCatalogFormValues,
  type ModelCatalogProviderOption
} from '@keeco/components/advanced';
import { normalizeInferencePricing } from '@keeco/components/advanced';
import {
  DataProDescriptions,
  DataProDetail,
  DataProDetailHeader,
  DataProSection
} from '@keeco/components/advanced/DataProDetail';
import {
  buildModelPriceTiersPayload,
  capabilitiesForDeclaredProtocols,
  catalogPriceFormValues
} from './ModelsPage';
import './ModelDetailPage.css';
import { modelWebSearchSummary } from '@keeco/components/advanced/ModelNativeCapabilitiesFields';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import { rebaseAdminHref, useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

const PRICE_CURRENCY_LABELS: Record<PriceCurrency, { name: string; unit: string }> = {
  CNY: { name: '人民币', unit: '元' },
  USD: { name: '美元', unit: '$' }
};

const PRICE_UNIT_OPTIONS: Array<{ value: ModelPriceDisplayUnit; label: string }> = [
  { value: '1k', label: '每千 Token' },
  { value: '1m', label: '每百万 Token' }
];

const DETAIL_SECTIONS = ['info', 'protocol', 'price'] as const;
type DetailSection = (typeof DETAIL_SECTIONS)[number];

function isDetailSection(value: string): value is DetailSection {
  return (DETAIL_SECTIONS as readonly string[]).includes(value);
}

function formatPriceSectionLabel(record: CatalogView): string {
  const currencies = new Set([
    record.inputPriceCurrency ?? record.priceCurrency,
    record.outputPriceCurrency ?? record.priceCurrency,
    record.cachePriceCurrency ?? record.priceCurrency
  ]);
  return Array.from(currencies)
    .map((currency) => {
      const info = PRICE_CURRENCY_LABELS[currency];
      return info ? `${info.name} ${currency} · ${info.unit}` : currency || '—';
    })
    .join(' / ');
}

type CatalogForm = ModelCatalogFormValues & {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
};

export default function ModelDetailPage() {
  const { tid: routeTenantId, section } = useAdminRouteQuery();
  const [searchParams, setSearchParams] = useSearchParams();
  const modelId = searchParams.get('id')?.trim() ?? '';
  const { user } = useAuth();
  const screens = Grid.useBreakpoint();
  const { pathname } = useLocation();
  const scope = useContext(ManagementScopeContext);
  const toolbar = useContext(ManagementToolbarContext);
  const canViewRequests = useCan('usage.viewAll');
  const { message } = App.useApp();

  const tenantId = routeTenantId || user?.tenantId || '';

  const activeSection: DetailSection = isDetailSection(section) ? section : 'info';

  const handleSectionChange = (key: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('section', key);
    setSearchParams(next, { replace: true });
  };

  const catalogQuery = useCatalog({ retry: false });
  const grantedOnly =
    Boolean(scope?.tenantId && modelId) &&
    catalogQuery.error?.status === 403 &&
    apiProblemCode(catalogQuery.error) === 'modelhub_unauthorized';
  const grantedQuery = useGrantedCatalogModel(scope?.tenantId ?? '', modelId, grantedOnly);
  const detailQuery = grantedOnly ? grantedQuery : catalogQuery;
  const managedModel = !catalogQuery.error
    ? catalogQuery.data?.find((item) => item.id === modelId && item.tenantId === tenantId)
    : undefined;
  const model =
    grantedOnly && !grantedQuery.error ? (grantedQuery.data ?? undefined) : managedModel;
  const canManage = Boolean(managedModel);
  const providersQuery = useProviders({ enabled: canManage });
  const modelHubRevision = useModelReferenceRevision();
  const modelSpecsQuery = useModelSpecs({ enabled: canManage });
  const grantsQuery = useGrants({ enabled: Boolean(model), retry: false });
  const routesQuery = useProviderRoutes(canManage ? modelId : undefined);
  const protocolRouteGraphQuery = useProtocolRouteGraph(canManage ? modelId : undefined);
  const updateCatalog = useUpdateCatalog();
  const updateProtocolRouteGraph = useUpdateProtocolRouteGraph(modelId || 'none');
  const verifyProtocolRouteGraph = useVerifyProtocolRouteGraph(modelId || 'none');

  const [editSection, setEditSection] = useState<ModelCatalogFormSection[] | null>(null);
  const [checkingUpstreamModel, setCheckingUpstreamModel] = useState(false);
  const [routeVerifyResult, setRouteVerifyResult] = useState<ProtocolRouteGraphVerifyResult | null>(
    null
  );
  const [verificationFocus, setVerificationFocus] = useState<
    Array<{ ingressProtocol: string; upstreamProtocol: string }>
  >([]);
  const verifyGenerationRef = useRef(0);
  const [draftGraph, setDraftGraph] = useState<ProtocolRouteGraph | null>(null);
  const [priceDisplayUnit, setPriceDisplayUnit] = useState<ModelPriceDisplayUnit>(
    DEFAULT_MODEL_PRICE_DISPLAY_UNIT
  );
  const [catalogForm] = Form.useForm<CatalogForm>();

  const savedGraph = protocolRouteGraphQuery.data;
  const routeGraph = draftGraph ?? savedGraph;
  const draftRouteEdges = routeGraph?.edges ?? [];
  const routeGraphDirty =
    !!draftGraph && !protocolRouteGraphEdgesEqual(draftGraph.edges, savedGraph?.edges ?? []);
  const codingAgentNativeGaps = useMemo(() => {
    const hasEnabledChannel = (routesQuery.data ?? []).some(
      (route) => !route.status || route.status === 'enabled'
    );
    if (hasEnabledChannel) return [];
    return draftRouteEdges
      .filter(
        (edge) =>
          edge.strategy === 'native' &&
          edge.ingressProtocol === edge.upstreamProtocol &&
          edge.ingressProtocol !== 'openai.embeddings'
      )
      .map((edge) => normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol);
  }, [draftRouteEdges, routesQuery.data]);
  const hasNoOpenRoutes = !hasOpenProtocolRoute(draftRouteEdges);
  const routeVerifyDenied =
    hasOpenProtocolRoute(draftRouteEdges) &&
    routeVerifyResult != null &&
    (routeVerifyResult.status !== 'ok' || routeVerifyResult.failedCount > 0);
  const canSaveProtocolRouteGraph =
    routeGraphDirty && !routeVerifyDenied && !verifyProtocolRouteGraph.isPending;

  const providers = (canManage && providersQuery.data) || [];
  const providersById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const modelSpec = useMemo(() => {
    if (!canManage || !model?.modelSpecId) return undefined;
    return (modelSpecsQuery.data ?? []).find((spec) => spec.id === model.modelSpecId);
  }, [canManage, model, modelSpecsQuery.data]);
  const modelReference = useMemo(() => {
    if (!model) return undefined;
    return findModelReference({
      modelId: model.modelId,
      upstreamModelId: model.upstreamModelId,
      ...assetLocalization(model),
      providerName: providersById.get(model.providerId)?.name
    });
  }, [modelHubRevision, model, providersById]);

  const tenantGrantEnabled = useMemo(() => {
    if (!model || !tenantId) return false;
    return (grantsQuery.data ?? []).some(
      (grant) =>
        grant.modelCatalogId === model.id &&
        grant.scope === 'tenant' &&
        grant.status === 'enabled' &&
        grant.subjectId === tenantId
    );
  }, [grantsQuery.data, model, tenantId]);

  const availability =
    grantsQuery.error?.status === 403
      ? '无权查看'
      : grantsQuery.error
        ? '读取失败'
        : grantsQuery.isLoading
          ? '读取中'
          : tenantGrantEnabled
            ? '全员可用'
            : '按授权';
  const priceTiers = useMemo(() => (model ? resolvePriceTiers(model) : []), [model]);

  const catalogProviderOptions = useMemo<ModelCatalogProviderOption[]>(
    () =>
      providers.map((provider) => ({
        value: provider.id,
        label: provider.name,
        searchLabel: `${provider.name} ${provider.providerKey}`,
        logo: resolveModelProviderLogo(provider.name, provider.baseUrl),
        disabled: provider.status !== 'active'
      })),
    [providers]
  );

  const provider = model ? providersById.get(model.providerId) : undefined;
  const openDocUrl = modelSpec?.openDocUrl?.trim() || modelReference?.docsUrl?.trim() || '';
  const publisher =
    modelSpec?.publisher?.trim() ||
    modelSpec?.vendor?.trim() ||
    model?.modelVendor?.trim() ||
    modelReference?.publisher ||
    '—';

  const fillEditForm = (record: CatalogView) => {
    const reference = findModelReference({
      modelId: record.modelId,
      upstreamModelId: record.upstreamModelId,
      ...assetLocalization(record),
      providerName: providersById.get(record.providerId)?.name
    });
    const modelSpecId = record.modelSpecId ?? reference?.id;
    catalogForm.resetFields();
    catalogForm.setFieldsValue({
      ...assetLocalization(record),
      publicModelId: reference?.defaultModelId,
      modelSpecId,
      providerId: record.providerId,
      upstreamModelId: record.upstreamModelId.trim() || record.modelId,
      upstreamModelName: record.upstreamModelName,
      baseModelName: record.baseModelName,
      ...assetLocalization(record),
      modelVendor: record.modelVendor,
      modelTypes: record.modelTypes ?? [],
      capabilities: record.modelFeatures ?? [],
      protocolCapabilities: record.protocolCapabilities ?? {},
      webSearchEnabled: record.webSearchEnabled ?? true,
      inferencePricing: record.inferencePricing ?? {},
      contextLength: record.contextLength ? formatTokenWindow(record.contextLength) : '',
      modelSource: record.modelSource ?? 'unknown',
      ...catalogPriceFormValues(record)
    });
  };

  const openSectionEdit = (sections: ModelCatalogFormSection[]) => {
    if (!model) return;
    setEditSection(sections);
  };

  const closeEdit = () => {
    setEditSection(null);
    setCheckingUpstreamModel(false);
  };

  const handleEditOpenChange = (open: boolean) => {
    if (open && model) {
      fillEditForm(model);
      return;
    }
    if (!open) {
      catalogForm.resetFields();
      setCheckingUpstreamModel(false);
    }
  };

  const editModalTitle =
    editSection?.includes('pricing') && editSection.length === 1
      ? '编辑价格'
      : editSection?.includes('asset') && editSection.length === 1
        ? '编辑模型资产'
        : editSection?.includes('channel')
          ? '编辑渠道配置'
          : '编辑';

  const handleSelectModelSpec = (spec?: ModelSpecView) => {
    if (!spec) return;
    catalogForm.setFieldsValue(modelSpecCatalogDefaults(spec));
  };

  const handleCheckUpstreamModel = async () => {
    try {
      await catalogForm.validateFields(['providerId', 'upstreamModelId']);
      const providerID = catalogForm.getFieldValue('providerId');
      const upstreamModelID = catalogForm.getFieldValue('upstreamModelId')?.trim();
      setCheckingUpstreamModel(true);
      const response = await providersApi.discoverModels({ providerId: providerID });
      const upstreamModels = response.data ?? [];
      const exactMatch = upstreamModels.find(
        (item) => (item.id || item.displayName || '').trim() === upstreamModelID
      );
      if (exactMatch) {
        const currentUpstreamModelName = catalogForm.getFieldValue('upstreamModelName')?.trim();
        if (!currentUpstreamModelName) {
          catalogForm.setFieldValue('upstreamModelName', exactMatch.displayName || exactMatch.id);
        }
        if (!catalogForm.getFieldValue('contextLength') && exactMatch.contextLength) {
          catalogForm.setFieldValue('contextLength', formatTokenWindow(exactMatch.contextLength));
        }
        message.success(`已在上游模型列表中找到 ${upstreamModelID}`);
        return;
      }
      message.warning('未在上游模型列表中找到该 ID，仍可保存，请确认供应商支持该调用 ID');
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'errorFields' in err) return;
      message.error((err as Error).message || '上游模型校验失败');
    } finally {
      setCheckingUpstreamModel(false);
    }
  };

  const handleSaveProtocolRouteGraph = async () => {
    if (!modelId || !routeGraph) return;
    const validation = validateProtocolRouteGraph(draftRouteEdges, routeGraph.protocols);
    if (!validation.valid) {
      message.error(validation.reason);
      return;
    }
    if (hasOpenProtocolRoute(draftRouteEdges)) {
      const focus = openProtocolRouteEdges(draftRouteEdges).map((edge) => ({
        ingressProtocol:
          normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol,
        upstreamProtocol:
          normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol
      }));
      setVerificationFocus(focus);
      const verifyResult = await runProtocolRouteVerify(routeGraph, { notify: false });
      if (!verifyResult || verifyResult.status !== 'ok' || verifyResult.failedCount > 0) {
        message.error('通路验证未通过（Deny），无法保存');
        return;
      }
    }
    try {
      await updateProtocolRouteGraph.mutateAsync(routeGraph);
      setDraftGraph(null);
      message.success('协议路由图已保存');
    } catch (err) {
      message.error((err as Error).message || '协议路由图保存失败');
    }
  };

  const runProtocolRouteVerify = async (
    graph: ProtocolRouteGraph,
    options?: { notify?: boolean }
  ): Promise<ProtocolRouteGraphVerifyResult | null> => {
    if (!modelId) return null;
    const validation = validateProtocolRouteGraph(graph.edges, graph.protocols);
    if (!validation.valid) {
      message.error(validation.reason);
      return null;
    }
    const generation = ++verifyGenerationRef.current;
    try {
      const result = await verifyProtocolRouteGraph.mutateAsync(graph);
      if (generation !== verifyGenerationRef.current) return null;
      setRouteVerifyResult(result);
      if (options?.notify === false) return result;
      if (result.openEdgeCount === 0) {
        message.warning('当前没有任何开通通路');
      } else if (result.status === 'ok') {
        message.success(`通路验证通过（${result.okCount} 条开通边）`);
      } else {
        message.warning(`通路验证未通过（Deny ${result.failedCount}）`);
      }
      return result;
    } catch (err) {
      if (generation !== verifyGenerationRef.current) return null;
      setRouteVerifyResult(null);
      message.error((err as Error).message || '通路验证失败');
      return null;
    }
  };

  const handleVerifyProtocolRouteGraph = async () => {
    if (!routeGraph) return;
    const focus = openProtocolRouteEdges(draftRouteEdges).map((edge) => ({
      ingressProtocol: normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol,
      upstreamProtocol:
        normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol
    }));
    setVerificationFocus(focus);
    await runProtocolRouteVerify(routeGraph, { notify: true });
  };

  const handleProtocolRouteGraphChange = (edges: ProtocolRouteEdge[]) => {
    if (!routeGraph) return;
    const next = editedProtocolRouteGraph(routeGraph, edges);
    const changedPairs = changedOpenProtocolRoutePairs(draftRouteEdges, next.edges);
    setDraftGraph(next);
    if (changedPairs.length === 0) {
      setVerificationFocus((current) =>
        current.filter((pair) =>
          edges.some(
            (edge) =>
              (edge.strategy === 'native' || edge.strategy === 'pass') &&
              (normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol) ===
                pair.ingressProtocol &&
              (normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol) ===
                pair.upstreamProtocol
          )
        )
      );
      return;
    }
    setVerificationFocus(changedPairs);
    setRouteVerifyResult(null);
    void runProtocolRouteVerify(next, { notify: false });
  };

  const handleDismissVerification = (ingressProtocol: string, upstreamProtocol: string) => {
    const ingress = normalizeProtocolRouteProtocol(ingressProtocol) ?? ingressProtocol;
    const upstream = normalizeProtocolRouteProtocol(upstreamProtocol) ?? upstreamProtocol;
    setVerificationFocus((current) =>
      current.filter(
        (pair) => !(pair.ingressProtocol === ingress && pair.upstreamProtocol === upstream)
      )
    );
  };

  const handleSave = async () => {
    if (!canManage || !model) return;
    try {
      await catalogForm.validateFields();
      const values = catalogForm.getFieldsValue(true) as CatalogForm;
      const payload = buildCatalogUpdatePayload(values, model, editSection ?? []);
      if ('error' in payload) {
        message.error(payload.error);
        return;
      }
      await updateCatalog.mutateAsync({ id: model.id, body: payload });
      message.success('模型已更新');
      closeEdit();
      await catalogQuery.refetch();
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'errorFields' in err) return;
      message.error((err as Error).message || '保存失败');
    }
  };

  return (
    <ProPageContainer surface="admin" className="tenant-model-detail-page">
      <DataProDetail
        isLoading={detailQuery.isLoading || (canManage && providersQuery.isLoading)}
        error={detailQuery.error ?? (canManage ? providersQuery.error : null)}
        data={model}
        isEmpty={(item) => !item}
        onRetry={() => {
          void detailQuery.refetch();
          if (canManage) void providersQuery.refetch();
        }}
        emptyDescription="未找到该模型"
        errorMessage="模型详情加载失败"
      >
        {(record) => (
          <>
            <DataProDetailHeader
              title={<Text strong>{record.displayName}</Text>}
              meta={
                <div className="model-detail-header-meta">
                  <Space size={12} wrap>
                    <Text type="secondary">
                      {scope?.tenantId && scope.tenantId === record.tenantId && toolbar?.name
                        ? toolbar.name + ' · 企业资源'
                        : '企业资源'}
                    </Text>
                    <Text type="secondary">可用范围：{availability}</Text>
                    {provider && <Text type="secondary">供应商：{provider.name}</Text>}
                  </Space>
                  <Space size={8}>
                    <StatusTag value={record.status} />
                    <Text type="secondary">
                      调用标识 <Text copyable={{ text: record.modelId }}>{record.modelId}</Text>
                    </Text>
                  </Space>
                </div>
              }
              extra={
                <Space size={8} wrap>
                  {canViewRequests && (
                    <Link to={gatewayRequestTracesPath(tenantId, { model: record.id })}>
                      查看请求
                    </Link>
                  )}
                  {canManage && (
                    <Link to={rebaseAdminHref(modelCatalogPath(tenantId, searchParams), pathname)}>
                      返回模型目录
                    </Link>
                  )}
                </Space>
              }
            />

            <InlineTabs
              className="model-detail-tabs"
              activeKey={activeSection}
              onChange={handleSectionChange}
              items={[
                { key: 'info', label: '基本信息' },
                { key: 'protocol', label: '协议路由' },
                { key: 'price', label: '价格' }
              ]}
            />

            {activeSection === 'info' && (
              <>
                <DataProSection
                  title="渠道配置"
                  extra={
                    canManage && (
                      <Button
                        type="link"
                        size="small"
                        icon={<Pencil size={14} aria-hidden />}
                        onClick={() => openSectionEdit(['channel'])}
                      >
                        编辑
                      </Button>
                    )
                  }
                >
                  <DataProDescriptions>
                    <DataProDescriptions.Item label="展示名称">
                      {record.displayName}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="调用 ID">
                      <Text copyable>{record.modelId}</Text>
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="上游模型 ID">
                      <Text copyable>{record.upstreamModelId}</Text>
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="上游模型名称">
                      {record.upstreamModelName}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="基础模型">
                      {record.baseModelName}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="供应商">
                      {provider?.name ?? record.providerId}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="来源">
                      {modelSourceLabel(record.modelSource)}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="上下文窗口">
                      {formatTokenWindow(record.contextLength) || '—'}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="模型类型" span={2}>
                      {(record.modelTypes ?? []).join('、') || '—'}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="能力" span={2}>
                      {(record.modelFeatures ?? []).join('、') || '—'}
                    </DataProDescriptions.Item>
                    <DataProDescriptions.Item label="标签" span={2}>
                      <GlobalTagList tags={modelDisplayTags(record)} max={12} size="small" />
                    </DataProDescriptions.Item>
                  </DataProDescriptions>
                </DataProSection>

                <DataProSection
                  title="模型资产"
                  extra={
                    canManage && (
                      <Button
                        type="link"
                        size="small"
                        icon={<Pencil size={14} aria-hidden />}
                        onClick={() => openSectionEdit(['asset'])}
                      >
                        编辑
                      </Button>
                    )
                  }
                >
                  {modelSpec || modelReference ? (
                    <DataProDescriptions>
                      <DataProDescriptions.Item label="资产 ID">
                        {modelSpec?.id || modelReference?.id || '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="发布方">
                        {publisher}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="官方名称">
                        {modelSpec?.officialName || modelReference?.displayName || '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="基础模型名">
                        {modelSpec?.baseModelName || record.baseModelName}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="资产状态">
                        {modelSpec ? modelSpecStatusLabel(modelSpec.status) : '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="发布日期">
                        {modelSpec?.releaseDate || modelReference?.releasedAt || '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="资产上下文">
                        {modelSpec?.contextWindow
                          ? formatTokenWindow(modelSpec.contextWindow)
                          : modelReference?.contextLength
                            ? formatTokenWindow(modelReference.contextLength)
                            : '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="最大输出">
                        {modelSpec?.maxOutputTokens
                          ? formatTokenWindow(modelSpec.maxOutputTokens)
                          : modelReference?.maxOutputTokens
                            ? formatTokenWindow(modelReference.maxOutputTokens)
                            : '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="公开文档" span={2}>
                        {openDocUrl ? (
                          <a href={openDocUrl} target="_blank" rel="noreferrer">
                            <Space size={4}>
                              <span>{openDocUrl}</span>
                              <ExternalLink size={13} aria-hidden />
                            </Space>
                          </a>
                        ) : (
                          '—'
                        )}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="说明" span={2}>
                        {modelSpec?.description?.trim() ||
                          modelReference?.description?.trim() ||
                          '—'}
                      </DataProDescriptions.Item>
                      <DataProDescriptions.Item label="模态" span={2}>
                        {(modelSpec?.modalities ?? modelReference?.modalities ?? []).join('、') ||
                          '—'}
                      </DataProDescriptions.Item>
                    </DataProDescriptions>
                  ) : (
                    <Text type="secondary">未关联平台模型资产</Text>
                  )}
                </DataProSection>
              </>
            )}

            {activeSection === 'protocol' && (
              <DataProSection
                title="协议路由图"
                extra={
                  canManage && (
                    <Space size={8} wrap>
                      <Button
                        size="small"
                        loading={verifyProtocolRouteGraph.isPending}
                        disabled={!draftRouteEdges.length || updateProtocolRouteGraph.isPending}
                        onClick={() => void handleVerifyProtocolRouteGraph()}
                      >
                        验证通路
                      </Button>
                      <SaveButton
                        size="small"
                        disabled={!canSaveProtocolRouteGraph}
                        loading={
                          updateProtocolRouteGraph.isPending || verifyProtocolRouteGraph.isPending
                        }
                        onClick={() => void handleSaveProtocolRouteGraph()}
                      >
                        保存{routeGraphDirty ? '（未保存）' : ''}
                      </SaveButton>
                    </Space>
                  )
                }
              >
                <Space style={{ marginBottom: 12 }}>
                  <Text type="secondary">
                    原生联网搜索：{record.webSearchEnabled === false ? '租户已关闭；' : ''}
                    {modelWebSearchSummary(record.protocolCapabilities)}
                  </Text>
                  {canManage && (
                    <Button type="link" size="small" onClick={() => openSectionEdit(['channel'])}>
                      配置
                    </Button>
                  )}
                </Space>
                {canManage ? (
                  <QueryState
                    isLoading={protocolRouteGraphQuery.isLoading}
                    error={protocolRouteGraphQuery.error}
                    data={routeGraph}
                    isEmpty={() => false}
                    onRetry={() => void protocolRouteGraphQuery.refetch()}
                    errorMessage="协议路由图加载失败"
                  >
                    {(graph) => (
                      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                        {hasNoOpenRoutes ? (
                          <Alert
                            showIcon
                            type="error"
                            title="尚未开通任何协议通路"
                            description="请从左侧客户端协议连到右侧上游协议，或右键将边设为原生 / 通路。当前模型无法接受任何协议调用。"
                          />
                        ) : null}
                        {codingAgentNativeGaps.length > 0 ? (
                          <Alert
                            showIcon
                            type="warning"
                            title="Coding Agent 上架未就绪"
                            description={`模型已开通原生协议边，但尚无启用的物理通道。Coding Agent 仅列出「原生边+ 启用通道」同时满足的模型。`}
                          />
                        ) : null}
                        {routeVerifyDenied ? (
                          <Alert
                            showIcon
                            type="error"
                            title="通路验证未通过（Deny）"
                            description="存在验证未通过的开通边。Deny仅为展示状态，不可手动设置；请补齐上游通道或调整策略后再保存。"
                          />
                        ) : null}
                        <ProtocolRouteGraphView
                          mode="edit"
                          graph={graph}
                          providerName={provider?.name}
                          providerBaseUrl={provider?.baseUrl}
                          disabled={
                            updateProtocolRouteGraph.isPending || verifyProtocolRouteGraph.isPending
                          }
                          verifying={verifyProtocolRouteGraph.isPending}
                          verification={routeVerifyResult?.edges ?? null}
                          verificationFocus={verificationFocus}
                          onDismissVerification={handleDismissVerification}
                          onChange={handleProtocolRouteGraphChange}
                        />
                      </Space>
                    )}
                  </QueryState>
                ) : (
                  <Text type="secondary">查看协议路由图需要模型管理权限</Text>
                )}
              </DataProSection>
            )}

            {activeSection === 'price' && (
              <>
                <DataProSection>
                  <div className="model-detail-price-controls">
                    <h2>Token 分段价格</h2>
                    <Text type="secondary">{formatPriceSectionLabel(record)}</Text>
                    <label htmlFor="model-detail-price-unit">价格单位</label>
                    <Select
                      id="model-detail-price-unit"
                      className="model-detail-price-unit-select"
                      size={screens.sm ? 'small' : 'large'}
                      value={priceDisplayUnit}
                      onChange={setPriceDisplayUnit}
                      options={PRICE_UNIT_OPTIONS}
                    />
                    {canManage && (
                      <Button
                        type="link"
                        size={screens.sm ? 'small' : 'large'}
                        icon={<Pencil size={14} aria-hidden />}
                        onClick={() => openSectionEdit(['pricing'])}
                      >
                        编辑价格
                      </Button>
                    )}
                  </div>

                  {/* Desktop table view */}
                  <div className="price-tier-table">
                    <Table
                      rowKey={(_, index) => String(index)}
                      size="small"
                      pagination={false}
                      scroll={{ x: 'max-content' }}
                      dataSource={priceTiers}
                      locale={{ emptyText: '暂无定价' }}
                      columns={[
                        {
                          title: '输入区间',
                          key: 'inputRange',
                          render: (_value, tier) =>
                            formatInputTokenRange(tier.minInputTokens, tier.maxInputTokens)
                        },
                        {
                          title: '输出区间',
                          key: 'outputRange',
                          render: (_value, tier) =>
                            formatOutputTokenRange(tier.minOutputTokens ?? 0, tier.maxOutputTokens)
                        },
                        {
                          title: '输入',
                          key: 'input',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.inputPricePer1k,
                              tier.inputPriceCentsPer1k,
                              record.inputPriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        },
                        {
                          title: '输出',
                          key: 'output',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.outputPricePer1k,
                              tier.outputPriceCentsPer1k,
                              record.outputPriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        },
                        {
                          title: '推理输出',
                          key: 'reasoning',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.reasoningOutputPricePer1k,
                              undefined,
                              record.outputPriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        },
                        {
                          title: '图片输出',
                          key: 'image',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.imageOutputPricePer1k,
                              undefined,
                              record.outputPriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        },
                        {
                          title: '隐式缓存命中',
                          key: 'implicitCache',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.implicitCacheHitPricePer1k,
                              tier.implicitCacheHitPriceCentsPer1k,
                              record.cachePriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        },
                        {
                          title: '显式缓存读取',
                          key: 'explicitCache',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.explicitCacheReadPricePer1k,
                              tier.explicitCacheReadPriceCentsPer1k,
                              record.cachePriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        },
                        {
                          title: '缓存创建',
                          key: 'cacheCreation',
                          render: (_value, tier) =>
                            formatTierPrice(
                              tier.cacheCreationPricePer1k,
                              tier.explicitCacheCreate5mPriceCentsPer1k ??
                                tier.explicitCacheCreate1hPriceCentsPer1k,
                              record.cachePriceCurrency ?? record.priceCurrency,
                              priceDisplayUnit
                            )
                        }
                      ]}
                    />
                  </div>

                  {/* Narrow card view */}
                  <PriceTierCards
                    tiers={priceTiers}
                    currency={record.priceCurrency}
                    inputCurrency={record.inputPriceCurrency}
                    outputCurrency={record.outputPriceCurrency}
                    cacheCurrency={record.cachePriceCurrency}
                    displayUnit={priceDisplayUnit}
                  />

                  <Text type="secondary" className="model-detail-price-note">
                    输入上限不包含，输出上限包含；不限表示无上限。
                  </Text>
                </DataProSection>

                <NonLanguagePricingSection
                  protocolCapabilities={record.protocolCapabilities}
                  inferencePricing={record.inferencePricing}
                />
              </>
            )}
          </>
        )}
      </DataProDetail>

      <Modal
        title={editModalTitle}
        open={canManage && Boolean(editSection)}
        overlaySize={
          editSection?.includes('pricing') && editSection.length === 1 ? 'wide' : 'standard'
        }
        className="admin-form-modal"
        onCancel={closeEdit}
        afterOpenChange={handleEditOpenChange}
        onOk={() => void handleSave()}
        confirmLoading={updateCatalog.isPending}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        forceRender
      >
        {canManage && editSection ? (
          <ModelCatalogForm<CatalogForm>
            form={catalogForm}
            priceMode="tiers"
            pricingSource={model}
            sections={editSection}
            providerOptions={catalogProviderOptions}
            modelSpecsQuery={modelSpecsQuery}
            providerPlaceholder="先在「API 与供应商」接入"
            configSubtitle="选择供应商，并填写该渠道实际接受的模型 ID 与名称。"
            checkingModel={checkingUpstreamModel}
            onCheckModel={handleCheckUpstreamModel}
            onModelSpecChange={(_modelSpecId, spec) => handleSelectModelSpec(spec)}
          />
        ) : null}
      </Modal>
    </ProPageContainer>
  );
}

function buildCatalogUpdatePayload(
  values: CatalogForm,
  model: CatalogView,
  sections: ModelCatalogFormSection[]
): UpdateCatalogRequest | { error: string } {
  if (sections.includes('pricing')) {
    const tiers = buildModelPriceTiersPayload(
      values.priceTiers,
      values.priceUnit ?? DEFAULT_MODEL_PRICE_INPUT_UNIT,
      model
    );
    if (!tiers) return { error: '请至少配置一档价格，且输入、输出分段区间均需连续' };
    return {
      pricing: {
        ...model.pricing,
        ...tiers,
        inferencePricing: normalizeInferencePricing(
          values.inferencePricing ?? model.inferencePricing
        )
      }
    };
  }
  const baseModelName =
    values.baseModelName?.trim() || localizedAsset(values, 'zh-CN').name.trim() || '';
  const modelIdentifier = values.upstreamModelId?.trim() || baseModelName;
  const upstreamModelName = values.upstreamModelName?.trim() || modelIdentifier;
  const displayName =
    localizedAsset(values, 'zh-CN').name.trim() || baseModelName || modelIdentifier;
  return {
    webSearchEnabled: values.webSearchEnabled ?? model.webSearchEnabled ?? true,
    providerId: values.providerId ?? '',
    modelSpecId: values.modelSpecId,
    upstreamModelId: modelIdentifier,
    upstreamModelName,
    baseModelName: baseModelName || modelIdentifier,
    ...assetLocalization({ ...values, name: values.name ?? displayName }),
    modelVendor: values.modelVendor?.trim() || undefined,
    modelTypes: values.modelTypes ?? [],
    modelFeatures: values.capabilities ?? [],
    protocolCapabilities: capabilitiesForDeclaredProtocols(
      values.protocolCapabilities ?? model.protocolCapabilities
    ),
    contextLength: parseTokenWindow(values.contextLength) ?? 0,
    modelSource: values.modelSource ?? 'unknown',
    status: model.status
  };
}

function modelSourceLabel(source?: CatalogView['modelSource']) {
  if (source === 'open') return '开源';
  if (source === 'closed') return '闭源';
  return '未知';
}

function modelSpecStatusLabel(status: ModelSpecView['status']) {
  if (status === 'stable') return '稳定';
  if (status === 'preview') return '预览';
  return '已弃用';
}

function modelDisplayTags(record: CatalogView) {
  const nonSourceTagRefs = record.tagRefs?.filter(
    (tag) => tag.type !== 'source' && tag.type !== 'context'
  );
  if (nonSourceTagRefs?.length) return nonSourceTagRefs;
  return [...(record.modelTypes ?? []), ...(record.modelFeatures ?? [])].filter(
    (tag): tag is string => Boolean(tag)
  );
}

function resolvePriceTiers(record: CatalogView): ModelPriceTier[] {
  if (record.priceTiers?.length) return record.priceTiers;
  return [
    {
      minInputTokens: 0,
      maxInputTokens: null,
      minOutputTokens: 0,
      maxOutputTokens: null,
      inputPricePer1k: record.inputPricePer1k ?? record.inputPriceCentsPer1k / 100,
      outputPricePer1k: record.outputPricePer1k ?? record.outputPriceCentsPer1k / 100,
      implicitCacheHitPricePer1k:
        record.implicitCacheHitPricePer1k ?? record.implicitCacheHitPriceCentsPer1k / 100,
      explicitCacheReadPricePer1k:
        record.explicitCacheReadPricePer1k ?? record.explicitCacheReadPriceCentsPer1k / 100,
      cacheCreationPricePer1k:
        record.cacheCreationPricePer1k ?? record.explicitCacheCreate5mPriceCentsPer1k / 100,
      reasoningOutputPricePer1k: record.reasoningOutputPricePer1k,
      imageOutputPricePer1k: record.imageOutputPricePer1k,
      inputPriceCentsPer1k: record.inputPriceCentsPer1k,
      outputPriceCentsPer1k: record.outputPriceCentsPer1k,
      implicitCacheHitPriceCentsPer1k: record.implicitCacheHitPriceCentsPer1k,
      explicitCacheReadPriceCentsPer1k: record.explicitCacheReadPriceCentsPer1k,
      explicitCacheCreate5mPriceCentsPer1k: record.explicitCacheCreate5mPriceCentsPer1k,
      explicitCacheCreate1hPriceCentsPer1k: record.explicitCacheCreate1hPriceCentsPer1k
    }
  ];
}

function formatRangeBound(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return `${n}`;
}

function formatInputTokenRange(min: number, max?: number | null) {
  const start = formatRangeBound(Number(min || 0));
  if (max == null) return `[${start}, 不限)`;
  return `[${start}, ${formatRangeBound(max)})`;
}

function formatOutputTokenRange(min: number, max?: number | null) {
  const start = formatRangeBound(Number(min || 0));
  if (max == null) return `[${start}, 不限]`;
  return `[${start}, ${formatRangeBound(max)}]`;
}

function formatTierPrice(
  per1k: number | undefined,
  legacyMinorPer1k: number | undefined,
  currency: PriceCurrency | undefined,
  unit: ModelPriceDisplayUnit
) {
  const minorPer1k = per1k === undefined || per1k === null ? legacyMinorPer1k : Number(per1k) * 100;
  return formatModelTokenPrice(minorPer1k, currency, unit);
}

/** Format a tier price as a plain number (no currency prefix or unit suffix) for narrow display. */
function formatTierPriceValue(
  per1k: number | undefined,
  legacyMinorPer1k: number | undefined,
  unit: ModelPriceDisplayUnit
): string {
  const minorPer1k = per1k === undefined || per1k === null ? legacyMinorPer1k : Number(per1k) * 100;
  if (minorPer1k == null || !Number.isFinite(Number(minorPer1k)) || Number(minorPer1k) < 0) {
    return '未配置';
  }
  const amount = modelPriceFromMinorPer1k(Number(minorPer1k), unit);
  return amount.toLocaleString('zh-CN', {
    minimumFractionDigits: unit === '1m' ? 2 : 4,
    maximumFractionDigits: unit === '1m' ? 4 : 6
  });
}

function PriceTierCards({
  tiers,
  currency,
  inputCurrency,
  outputCurrency,
  cacheCurrency,
  displayUnit
}: {
  tiers: ModelPriceTier[];
  currency: PriceCurrency | undefined;
  inputCurrency: PriceCurrency | undefined;
  outputCurrency: PriceCurrency | undefined;
  cacheCurrency: PriceCurrency | undefined;
  displayUnit: ModelPriceDisplayUnit;
}) {
  const mixedCurrencies =
    new Set([inputCurrency ?? currency, outputCurrency ?? currency, cacheCurrency ?? currency])
      .size > 1;
  if (tiers.length === 0) {
    return (
      <div className="price-tier-cards">
        <Text type="secondary">暂无定价</Text>
      </div>
    );
  }
  return (
    <div className="price-tier-cards">
      {tiers.map((tier, index) => {
        const rows: Array<{ label: string; value: string; currency?: PriceCurrency }> = [
          {
            label: '输入区间',
            value: formatInputTokenRange(tier.minInputTokens, tier.maxInputTokens)
          },
          {
            label: '输出区间',
            value: formatOutputTokenRange(tier.minOutputTokens ?? 0, tier.maxOutputTokens)
          },
          {
            label: '输入',
            currency: inputCurrency ?? currency,
            value: formatTierPriceValue(
              tier.inputPricePer1k,
              tier.inputPriceCentsPer1k,
              displayUnit
            )
          },
          {
            label: '输出',
            currency: outputCurrency ?? currency,
            value: formatTierPriceValue(
              tier.outputPricePer1k,
              tier.outputPriceCentsPer1k,
              displayUnit
            )
          },
          {
            label: '推理输出',
            currency: outputCurrency ?? currency,
            value: formatTierPriceValue(tier.reasoningOutputPricePer1k, undefined, displayUnit)
          },
          {
            label: '图片输出',
            currency: outputCurrency ?? currency,
            value: formatTierPriceValue(tier.imageOutputPricePer1k, undefined, displayUnit)
          },
          {
            label: '隐式缓存命中',
            currency: cacheCurrency ?? currency,
            value: formatTierPriceValue(
              tier.implicitCacheHitPricePer1k,
              tier.implicitCacheHitPriceCentsPer1k,
              displayUnit
            )
          },
          {
            label: '显式缓存读取',
            currency: cacheCurrency ?? currency,
            value: formatTierPriceValue(
              tier.explicitCacheReadPricePer1k,
              tier.explicitCacheReadPriceCentsPer1k,
              displayUnit
            )
          },
          {
            label: '缓存创建',
            currency: cacheCurrency ?? currency,
            value: formatTierPriceValue(
              tier.cacheCreationPricePer1k,
              tier.explicitCacheCreate5mPriceCentsPer1k ??
                tier.explicitCacheCreate1hPriceCentsPer1k,
              displayUnit
            )
          }
        ];
        return (
          <div key={index} className="price-tier-card">
            <Text strong className="price-tier-card-title">
              分段 {index + 1}
            </Text>
            {rows.map(({ label, value, currency: rowCurrency }) => (
              <div key={label} className="price-tier-card-row">
                <span className="price-tier-card-label">{label}</span>
                <span className="price-tier-card-value">
                  {mixedCurrencies && rowCurrency && value !== '未配置'
                    ? `${rowCurrency} ${value}`
                    : value}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function NonLanguagePricingSection({
  protocolCapabilities,
  inferencePricing
}: {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  inferencePricing?: Partial<Record<ModelProtocol, InferencePrice>>;
}) {
  const declared = MEDIA_INFERENCE_INTERFACES.filter(
    ({ protocol }) => protocolCapabilities?.[protocol]?.nonStreaming === true
  );
  return (
    <DataProSection title="非语言接口计费">
      {declared.length === 0 ? (
        <Text type="secondary">此模型未声明非语言接口。</Text>
      ) : (
        <DataProDescriptions column={1}>
          {declared.map(({ protocol, label }) => {
            const price = inferencePricing?.[protocol];
            const value = price?.unit
              ? price.pricePerUnit !== undefined
                ? `${price.pricePerUnit} / ${price.unit}`
                : price.unit
              : '未配置';
            return (
              <DataProDescriptions.Item key={protocol} label={label}>
                {value}
              </DataProDescriptions.Item>
            );
          })}
        </DataProDescriptions>
      )}
    </DataProSection>
  );
}
