import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { localizedAsset, assetLocalization } from '@keeco/contracts';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useModelReferenceRevision } from '@keeco/shared/hooks/useCommunityModelHub';
import {
  Alert,
  App,
  Button,
  Form,
  GlobalTagList,
  Modal,
  QueryState,
  Space,
  StatusTag,
  Switch,
  Table,
  Typography
} from '@keeco/components/basic';
import { ExternalLink, Pencil } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  providersApi,
  type CatalogView,
  type ModelPriceTier,
  type ModelProtocol,
  type ModelProtocolCapability,
  type ModelSpecView,
  type PriceCurrency,
  type ProtocolRouteEdge,
  type ProtocolRouteGraphVerifyResult,
  type UpdateCatalogRequest
} from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { resolveModelProviderLogo } from '@keeco/shared/branding';
import {
  DEFAULT_MODEL_PRICE_DISPLAY_UNIT,
  DEFAULT_MODEL_PRICE_INPUT_UNIT,
  changedOpenProtocolRoutePairs,
  defaultProtocolRouteGraph,
  findModelReference,
  formatModelTokenPrice,
  formatTokenWindow,
  hasOpenProtocolRoute,
  normalizeProtocolRouteProtocol,
  openProtocolRouteEdges,
  parseTokenWindow,
  validateProtocolRouteGraph,
  type ModelPriceDisplayUnit
} from '@keeco/shared/domain';
import {
  useCatalog,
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
import { tenantRoute, useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

type CatalogForm = ModelCatalogFormValues & {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
};

export default function ModelDetailPage() {
  const { tid: routeTenantId } = useAdminRouteQuery();
  const [searchParams] = useSearchParams();
  const modelId = searchParams.get('id')?.trim() ?? '';
  const { user } = useAuth();
  const { message } = App.useApp();

  const tenantId = routeTenantId || user?.tenantId || '';

  const catalogQuery = useCatalog();
  const providersQuery = useProviders();
  const modelHubRevision = useModelReferenceRevision();
  const modelSpecsQuery = useModelSpecs();
  const grantsQuery = useGrants();
  const routesQuery = useProviderRoutes(modelId || undefined);
  const protocolRouteGraphQuery = useProtocolRouteGraph(modelId || undefined);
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
  const [draftRouteEdges, setDraftRouteEdges] = useState(
    () => defaultProtocolRouteGraph(modelId || 'none').edges
  );
  const [priceDisplayUnit, setPriceDisplayUnit] = useState<ModelPriceDisplayUnit>(
    DEFAULT_MODEL_PRICE_DISPLAY_UNIT
  );
  const [catalogForm] = Form.useForm<CatalogForm>();

  useEffect(() => {
    const nextEdges = protocolRouteGraphQuery.data?.edges?.length
      ? protocolRouteGraphQuery.data.edges
      : modelId
        ? defaultProtocolRouteGraph(modelId).edges
        : null;
    if (!nextEdges) return;
    setDraftRouteEdges((current) =>
      protocolRouteGraphEdgesEqual(current, nextEdges) ? current : nextEdges
    );
  }, [modelId, protocolRouteGraphQuery.dataUpdatedAt, protocolRouteGraphQuery.isSuccess]);

  const savedRouteEdges =
    protocolRouteGraphQuery.data?.edges ?? defaultProtocolRouteGraph(modelId || 'none').edges;
  const routeGraphDirty = !protocolRouteGraphEdgesEqual(draftRouteEdges, savedRouteEdges);
  const routeGraph = useMemo(
    () =>
      protocolRouteGraphQuery.data
        ? { ...protocolRouteGraphQuery.data, edges: draftRouteEdges }
        : defaultProtocolRouteGraph(modelId || 'none'),
    [draftRouteEdges, modelId, protocolRouteGraphQuery.data]
  );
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

  const providers = providersQuery.data ?? [];
  const providersById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const model = useMemo(
    () => catalogQuery.data?.find((item) => item.id === modelId),
    [catalogQuery.data, modelId]
  );
  const modelSpec = useMemo(() => {
    if (!model?.modelSpecId) return undefined;
    return (modelSpecsQuery.data ?? []).find((spec) => spec.id === model.modelSpecId);
  }, [model, modelSpecsQuery.data]);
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
      ? '编辑分段计价'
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
    if (!modelId) return;
    const validation = validateProtocolRouteGraph(draftRouteEdges, modelId);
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
      const verifyResult = await runProtocolRouteVerify(draftRouteEdges, { notify: false });
      if (!verifyResult || verifyResult.status !== 'ok' || verifyResult.failedCount > 0) {
        message.error('通路验证未通过（Deny），无法保存');
        return;
      }
    }
    try {
      await updateProtocolRouteGraph.mutateAsync({
        ...routeGraph,
        modelId,
        edges: draftRouteEdges
      });
      message.success('协议路由图已保存');
    } catch (err) {
      message.error((err as Error).message || '协议路由图保存失败');
    }
  };

  const runProtocolRouteVerify = async (
    edges: ProtocolRouteEdge[],
    options?: { notify?: boolean }
  ): Promise<ProtocolRouteGraphVerifyResult | null> => {
    if (!modelId) return null;
    const validation = validateProtocolRouteGraph(edges, modelId);
    if (!validation.valid) {
      message.error(validation.reason);
      return null;
    }
    const generation = ++verifyGenerationRef.current;
    try {
      const result = await verifyProtocolRouteGraph.mutateAsync({
        ...routeGraph,
        modelId,
        edges
      });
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
    const focus = openProtocolRouteEdges(draftRouteEdges).map((edge) => ({
      ingressProtocol: normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol,
      upstreamProtocol:
        normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol
    }));
    setVerificationFocus(focus);
    await runProtocolRouteVerify(draftRouteEdges, { notify: true });
  };

  const handleProtocolRouteGraphChange = (edges: ProtocolRouteEdge[]) => {
    const changedPairs = changedOpenProtocolRoutePairs(draftRouteEdges, edges);
    setDraftRouteEdges(edges);
    if (changedPairs.length === 0) {
      // Reject-only edits: drop bubbles for edges that are no longer open.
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
    void runProtocolRouteVerify(edges, { notify: false });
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
    if (!model) return;
    try {
      await catalogForm.validateFields();
      const values = catalogForm.getFieldsValue(true) as CatalogForm;
      const payload = buildCatalogUpdatePayload(values, model);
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
        isLoading={catalogQuery.isLoading || providersQuery.isLoading}
        error={catalogQuery.error ?? providersQuery.error}
        data={model}
        isEmpty={(item) => !item}
        onRetry={() => {
          void catalogQuery.refetch();
          void providersQuery.refetch();
        }}
        emptyDescription="未找到该模型"
        errorMessage="模型详情加载失败"
      >
        {(record) => (
          <>
            <DataProDetailHeader
              title={<Text strong>{record.displayName}</Text>}
              meta={
                <>
                  <StatusTag value={record.status} />
                  <Text type="secondary" copyable={{ text: record.modelId }}>
                    {record.modelId}
                  </Text>
                </>
              }
              extra={<Link to={tenantRoute(tenantId, 'models')}>返回模型目录</Link>}
            />

            <DataProSection
              title="渠道配置"
              extra={
                <Button
                  type="link"
                  size="small"
                  icon={<Pencil size={14} aria-hidden />}
                  onClick={() => openSectionEdit(['channel'])}
                >
                  编辑
                </Button>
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
                <DataProDescriptions.Item label="全员可用">
                  {tenantGrantEnabled ? '是' : '否'}
                </DataProDescriptions.Item>
                <DataProDescriptions.Item label="标签" span={2}>
                  <GlobalTagList tags={modelDisplayTags(record)} max={12} size="small" />
                </DataProDescriptions.Item>
              </DataProDescriptions>
            </DataProSection>

            <DataProSection
              title="模型资产"
              extra={
                <Button
                  type="link"
                  size="small"
                  icon={<Pencil size={14} aria-hidden />}
                  onClick={() => openSectionEdit(['asset'])}
                >
                  编辑
                </Button>
              }
            >
              {modelSpec || modelReference ? (
                <DataProDescriptions>
                  <DataProDescriptions.Item label="资产 ID">
                    {modelSpec?.id || modelReference?.id || '—'}
                  </DataProDescriptions.Item>
                  <DataProDescriptions.Item label="发布方">{publisher}</DataProDescriptions.Item>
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
                    {modelSpec?.description?.trim() || modelReference?.description?.trim() || '—'}
                  </DataProDescriptions.Item>
                  <DataProDescriptions.Item label="模态" span={2}>
                    {(modelSpec?.modalities ?? modelReference?.modalities ?? []).join('、') || '—'}
                  </DataProDescriptions.Item>
                </DataProDescriptions>
              ) : (
                <Text type="secondary">未关联平台模型资产</Text>
              )}
            </DataProSection>

            <DataProSection
              title="分段计价"
              extra={
                <Space size={8}>
                  <Text type="secondary">{record.priceCurrency ?? '—'}</Text>
                  <Switch
                    size="small"
                    checked={priceDisplayUnit === '1m'}
                    checkedChildren="1M"
                    unCheckedChildren="1K"
                    aria-label="价格单位"
                    onChange={(checked) => setPriceDisplayUnit(checked ? '1m' : '1k')}
                  />
                  <Button
                    type="link"
                    size="small"
                    icon={<Pencil size={14} aria-hidden />}
                    onClick={() => openSectionEdit(['pricing'])}
                  >
                    编辑
                  </Button>
                </Space>
              }
            >
              <Table
                rowKey={(_, index) => String(index)}
                size="small"
                pagination={false}
                scroll={{ x: 'max-content' }}
                dataSource={priceTiers}
                locale={{ emptyText: '暂无定价' }}
                columns={[
                  {
                    title: '输入 Token',
                    key: 'inputRange',
                    render: (_value, tier) =>
                      formatTokenRange(tier.minInputTokens, tier.maxInputTokens)
                  },
                  {
                    title: '输出 Token',
                    key: 'outputRange',
                    render: (_value, tier) =>
                      formatTokenRange(tier.minOutputTokens ?? 0, tier.maxOutputTokens)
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
                    title: '图像输出',
                    key: 'image',
                    render: (_value, tier) =>
                      formatTierPrice(
                        tier.imageOutputPricePer1k,
                        undefined,
                        record.outputPriceCurrency ?? record.priceCurrency,
                        priceDisplayUnit
                      )
                  }
                ]}
              />
            </DataProSection>

            <DataProSection
              title="协议路由图"
              extra={
                <Space size={8} wrap>
                  <Button
                    size="small"
                    loading={verifyProtocolRouteGraph.isPending}
                    disabled={updateProtocolRouteGraph.isPending}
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
              }
            >
              <Space style={{ marginBottom: 12 }}>
                <Text type="secondary">
                  原生联网搜索：{record.webSearchEnabled === false ? '租户已关闭；' : ''}
                  {modelWebSearchSummary(record.protocolCapabilities)}
                </Text>
                <Button type="link" size="small" onClick={() => openSectionEdit(['channel'])}>
                  配置
                </Button>
              </Space>
              <QueryState
                isLoading={protocolRouteGraphQuery.isLoading}
                error={protocolRouteGraphQuery.error}
                data={routeGraph}
                isEmpty={(graph) => !graph.edges?.length}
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
                        description={`模型已开通原生协议边，但尚无启用的物理通道。Coding Agent 仅列出「原生边 + 启用通道」同时满足的模型。`}
                      />
                    ) : null}
                    {routeVerifyDenied ? (
                      <Alert
                        showIcon
                        type="error"
                        title="通路验证未通过（Deny）"
                        description="存在验证未通过的开通边。Deny 仅为展示状态，不可手动设置；请补齐上游通道或调整策略后再保存。"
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
            </DataProSection>
          </>
        )}
      </DataProDetail>

      <Modal
        title={editModalTitle}
        open={Boolean(editSection)}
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
        {editSection ? (
          <ModelCatalogForm<CatalogForm>
            form={catalogForm}
            priceMode="tiers"
            sections={editSection}
            providerOptions={catalogProviderOptions}
            modelSpecs={modelSpecsQuery.data ?? []}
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
  model: CatalogView
): UpdateCatalogRequest | { error: string } {
  const tiersPayload = buildModelPriceTiersPayload(
    values.priceTiers,
    values.priceUnit ?? DEFAULT_MODEL_PRICE_INPUT_UNIT
  );
  if (!tiersPayload) {
    return { error: '请至少配置一档价格，且输入、输出分段区间均需连续' };
  }
  const { priceTiers, flat } = tiersPayload;
  const baseModelName =
    values.baseModelName?.trim() || localizedAsset(values, 'zh-CN').name.trim() || '';
  const modelIdentifier = values.upstreamModelId?.trim() || baseModelName;
  const upstreamModelName = values.upstreamModelName?.trim() || modelIdentifier;
  const displayName =
    localizedAsset(values, 'zh-CN').name.trim() || baseModelName || modelIdentifier;
  return {
    webSearchEnabled: values.webSearchEnabled ?? model.webSearchEnabled ?? true,
    inferencePricing: normalizeInferencePricing(values.inferencePricing ?? model.inferencePricing),
    providerId: values.providerId ?? '',
    modelSpecId: values.modelSpecId,
    upstreamModelId: modelIdentifier,
    upstreamModelName,
    baseModelName: baseModelName || modelIdentifier,
    ...assetLocalization({ ...values, name: values.name ?? { zh: displayName } }),
    modelVendor: values.modelVendor?.trim() || undefined,
    modelTypes: values.modelTypes ?? [],
    modelFeatures: values.capabilities ?? [],
    protocolCapabilities: capabilitiesForDeclaredProtocols(
      values.protocolCapabilities ?? model.protocolCapabilities
    ),
    contextLength: parseTokenWindow(values.contextLength) ?? 0,
    modelSource: values.modelSource ?? 'unknown',
    priceCurrency: flat.priceCurrency,
    inputPriceCurrency: flat.inputPriceCurrency,
    outputPriceCurrency: flat.outputPriceCurrency,
    cachePriceCurrency: flat.cachePriceCurrency,
    inputPricePer1k: flat.inputPricePer1k,
    outputPricePer1k: flat.outputPricePer1k,
    implicitCacheHitPricePer1k: flat.implicitCacheHitPricePer1k,
    explicitCacheReadPricePer1k: flat.explicitCacheReadPricePer1k,
    cacheCreationPricePer1k: flat.cacheCreationPricePer1k,
    reasoningOutputPricePer1k: flat.reasoningOutputPricePer1k,
    imageOutputPricePer1k: flat.imageOutputPricePer1k,
    maxOutputTokens: flat.maxOutputTokens,
    priceTiers,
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

function formatTokenRange(min: number, max?: number | null) {
  const start = Number(min || 0).toLocaleString(interfaceLocale());
  if (max == null) return `${start} – ∞`;
  return `${start} – ${Number(max).toLocaleString(interfaceLocale())}`;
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
