import { assetLocalization, localizedAsset } from '@keeco/contracts';
import { useModelReferenceRevision } from '@keeco/shared/hooks/useCommunityModelHub';
import {
  App,
  Button,
  Descriptions,
  Dropdown,
  Form,
  GlobalTagList,
  Grid,
  Modal,
  Popover,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
  useHighImpactConfirm
} from '@keeco/components/basic';
import { type ProColumns, type ProFormInstance } from '@keeco/components/advanced/ProControls';
import { MoreHorizontal, Plus, Search } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  buildModelPriceTiersPayload,
  catalogPriceFormValues,
  DataProTable,
  ModelCatalogForm,
  modelSpecCatalogDefaults,
  normalizeInferencePricing,
  ProPageContainer,
  type ModelCatalogFormValues,
  type ModelCatalogProviderOption
} from '@keeco/components/advanced';
import { TableActionGroup, useRemoteTableState } from '@keeco/components';
import { openModelDetailInNewTab } from './modelDetailNavigation';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import {
  providersApi,
  type CatalogView,
  type DiscoveredProviderModel,
  type GrantView,
  type ModelProtocol,
  type ModelProtocolCapability,
  type ModelSource,
  type ModelSpecView,
  type UpdateCatalogRequest
} from '@keeco/shared/api';
import { tenantRoute, useAdminRouteQuery } from '../../routing';
import { useAuth } from '@keeco/shared/auth';
import {
  BrandLogoAvatar,
  resolveModelProviderLogo,
  type BrandLogoRecord
} from '@keeco/shared/branding';
import {
  DEFAULT_MODEL_PRICE_DISPLAY_UNIT,
  DEFAULT_MODEL_PRICE_INPUT_UNIT,
  findModelReference,
  formatModelTokenPrice,
  formatTokenWindow,
  parseTokenWindow,
  type ModelPriceDisplayUnit
} from '@keeco/shared/domain';
import {
  useCatalogTable,
  useCatalogDefault,
  useSetCatalogDefault,
  useCreateGrant,
  useDeleteCatalog,
  useDeleteGrant,
  useGrants,
  useModelSpecs,
  useProviders,
  useUpdateCatalog
} from '@keeco/shared/hooks';
import './ModelsPage.css';

export { buildModelPriceTiersPayload, catalogPriceFormValues };

const ModelDetailPage = lazy(() => import('./ModelDetailPage'));

const { Text } = Typography;

type CatalogForm = ModelCatalogFormValues & {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
};

interface ModelQueryForm {
  keyword?: string;
  providerId: string;
  status: CatalogView['status'] | 'all';
  modelSource: ModelSource | 'all';
}

interface CatalogModalState {
  open: boolean;
  record?: CatalogView;
}

export interface ProviderModelDraft {
  providerId: string;
  upstreamModelId: string;
  upstreamModelName: string;
  baseModelName: string;
  displayName: string;
  contextLength?: number;
}

export function providerModelDraftFromSearchParams(
  searchParams: URLSearchParams
): ProviderModelDraft | undefined {
  if (searchParams.get('create') !== 'provider-model') return undefined;
  const providerId = searchParams.get('provider')?.trim() ?? '';
  const upstreamModelId = searchParams.get('upstreamModelId')?.trim() ?? '';
  if (!providerId || !upstreamModelId) return undefined;

  const upstreamModelName = searchParams.get('upstreamModelName')?.trim() || upstreamModelId;
  const rawContextLength = searchParams.get('contextLength')?.trim() ?? '';
  const parsedContextLength = rawContextLength ? Number(rawContextLength) : Number.NaN;
  const contextLength =
    Number.isSafeInteger(parsedContextLength) && parsedContextLength >= 0
      ? parsedContextLength
      : undefined;

  return {
    providerId,
    upstreamModelId,
    upstreamModelName,
    baseModelName: upstreamModelName,
    displayName: upstreamModelName,
    ...(contextLength == null ? {} : { contextLength })
  };
}

export function matchProviderModelSpec(
  modelSpecs: readonly ModelSpecView[],
  draft: ProviderModelDraft
): ModelSpecView | undefined {
  const draftTokens = identifierTokens([
    draft.upstreamModelId,
    draft.upstreamModelName,
    draft.baseModelName,
    draft.displayName
  ]);
  const exactMatches = uniqueModelSpecMatches(modelSpecs, draftTokens);
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactMatches.length > 1) return undefined;

  const familyTokens = new Set(
    [...draftTokens]
      .map(stripChannelModelQualifier)
      .filter((token) => token && !draftTokens.has(token))
  );
  const familyMatches = uniqueModelSpecMatches(modelSpecs, familyTokens);
  return familyMatches.length === 1 ? familyMatches[0] : undefined;
}

export function providerModelCatalogDefaults(
  draft: ProviderModelDraft,
  spec?: ModelSpecView
): Partial<CatalogForm> {
  const assetDefaults = spec
    ? modelSpecCatalogDefaults(spec)
    : {
        modelSpecId: undefined,
        baseModelName: draft.baseModelName,
        name: draft.displayName,
        contextLength: draft.contextLength == null ? '' : formatTokenWindow(draft.contextLength)
      };
  return {
    publicModelId: undefined,
    ...assetDefaults,
    providerId: draft.providerId,
    upstreamModelId: draft.upstreamModelId,
    upstreamModelName: draft.upstreamModelName
  };
}

function uniqueModelSpecMatches(
  modelSpecs: readonly ModelSpecView[],
  candidates: ReadonlySet<string>
) {
  if (candidates.size === 0) return [];
  return modelSpecs.filter((spec) => {
    const specTokens = identifierTokens([
      spec.id,
      spec.id.split('/').at(-1),
      spec.officialName,
      spec.baseModelName,
      spec.displayName
    ]);
    return [...specTokens].some((token) => candidates.has(token));
  });
}

function identifierTokens(values: Array<string | undefined>) {
  const tokens = new Set<string>();
  for (const value of values) {
    const normalized = normalizeModelIdentifier(value);
    if (normalized) tokens.add(normalized);
    const lastSegment = value?.split('/').at(-1);
    const normalizedLastSegment = normalizeModelIdentifier(lastSegment);
    if (normalizedLastSegment) tokens.add(normalizedLastSegment);
  }
  return tokens;
}

function normalizeModelIdentifier(value?: string) {
  return (value ?? '')
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');
}

function stripChannelModelQualifier(value: string) {
  let result = value;
  while (/(?:-chat|-instruct|-latest|-completion|-completions)$/.test(result)) {
    result = result.replace(/(?:-chat|-instruct|-latest|-completion|-completions)$/, '');
  }
  return result;
}

const CLOSED_CATALOG_MODAL: CatalogModalState = { open: false };

export default function ModelsPage() {
  const [searchParams] = useSearchParams();
  const detailModelId = searchParams.get('id')?.trim();
  if (detailModelId) {
    return (
      <Suspense fallback={null}>
        <ModelDetailPage />
      </Suspense>
    );
  }
  return <ModelsCatalogPage />;
}

function ModelsCatalogPage() {
  const screens = Grid.useBreakpoint();
  const isNarrow = !screens.md;
  const isDesktop = Boolean(screens.lg);
  const isWide = Boolean(screens.xl);
  /** Phone: edit only; tablet: edit + request drill-down; desktop: all actions inline. */
  const actionMaxVisible = isNarrow ? 1 : isDesktop ? 3 : 2;
  const { message } = App.useApp();
  const highImpact = useHighImpactConfirm();

  const navigate = useNavigate();
  const { tid: routeTenantId } = useAdminRouteQuery();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tableState, setTableState] = useRemoteTableState({ defaultPageSize: 10 });
  const modelFilters = {
    status: ['enabled', 'disabled'].includes(searchParams.get('status') ?? '')
      ? (searchParams.get('status') as CatalogView['status'])
      : ('all' as const),
    modelSource: ['open', 'closed', 'unknown'].includes(searchParams.get('modelSource') ?? '')
      ? (searchParams.get('modelSource') as ModelSource)
      : ('all' as const)
  };
  const { user } = useAuth();
  const currentTenantId = user?.tenantId;
  const catalogDefault = useCatalogDefault();
  const setCatalogDefault = useSetCatalogDefault();
  const grantsQuery = useGrants();
  const providersQuery = useProviders();
  useModelReferenceRevision();
  const modelSpecsQuery = useModelSpecs();

  const updateCatalog = useUpdateCatalog();
  const deleteCatalog = useDeleteCatalog();
  const createGrant = useCreateGrant();
  const deleteGrant = useDeleteGrant();

  const [catalogModal, setCatalogModal] = useState<CatalogModalState>(CLOSED_CATALOG_MODAL);
  const [checkingUpstreamModel, setCheckingUpstreamModel] = useState(false);
  const [grantToggleModelId, setGrantToggleModelId] = useState<string>();
  const [statusToggleModelId, setStatusToggleModelId] = useState<string>();
  const [priceDisplayUnit, setPriceDisplayUnit] = useState<ModelPriceDisplayUnit>(
    DEFAULT_MODEL_PRICE_DISPLAY_UNIT
  );
  const [catalogForm] = Form.useForm<CatalogForm>();
  const queryFormRef = useRef<ProFormInstance<ModelQueryForm> | undefined>(undefined);

  const grants = grantsQuery.data ?? [];
  const providers = providersQuery.data ?? [];
  const providersById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const tenantGrantsByCatalogId = useMemo(() => {
    const result = new Map<string, GrantView>();
    for (const grant of grants) {
      if (grant.scope !== 'tenant' || grant.status !== 'enabled') continue;
      if (currentTenantId && grant.subjectId !== currentTenantId) continue;
      result.set(grant.modelCatalogId, grant);
    }
    return result;
  }, [grants, currentTenantId]);
  const providerFilter = searchParams.get('provider') ?? 'all';
  const selectedProviderFilter =
    providerFilter === 'all' || providers.some((p) => p.id === providerFilter)
      ? providerFilter
      : 'all';
  const activeProvider =
    selectedProviderFilter === 'all'
      ? undefined
      : providers.find((p) => p.id === selectedProviderFilter);
  const catalogTableQuery = useCatalogTable({
    ...tableState,
    providerId: selectedProviderFilter === 'all' ? undefined : selectedProviderFilter,
    status: modelFilters.status === 'all' ? undefined : modelFilters.status,
    modelSource: modelFilters.modelSource === 'all' ? undefined : modelFilters.modelSource
  });
  const tableCatalog = catalogTableQuery.data?.data ?? [];
  const catalogTotal = catalogTableQuery.data?.pagination?.total ?? tableCatalog.length;

  const providerName = (id: string) => providersById.get(id)?.name ?? id.slice(0, 8);
  const providerLogo = (id: string) => {
    const provider = providersById.get(id);
    return resolveModelProviderLogo(provider?.name, provider?.baseUrl, id);
  };

  const providerFilterOptions = useMemo(
    () => [
      { label: '全部供应商', value: 'all', searchLabel: '全部供应商' },
      ...providers.map((p) => ({
        label: (
          <ProviderOptionLabel
            name={p.name}
            logo={resolveModelProviderLogo(p.name, p.baseUrl, p.id)}
          />
        ),
        value: p.id,
        searchLabel: `${p.providerKey} ${p.name} ${p.baseUrl}`
      }))
    ],
    [providers]
  );
  const catalogProviderOptions = useMemo<ModelCatalogProviderOption[]>(
    () =>
      providers.map((p) => ({
        label: (
          <ProviderOptionLabel
            name={p.name}
            logo={resolveModelProviderLogo(p.name, p.baseUrl, p.id)}
          />
        ),
        value: p.id,
        searchLabel: `${p.providerKey} ${p.name} ${p.baseUrl}`
      })),
    [providers]
  );

  const catalogReference = (record: CatalogView) =>
    findModelReference({
      modelId: record.modelId,
      upstreamModelId: record.upstreamModelId,
      ...assetLocalization({ ...record, name: record.name ?? record.displayName }),
      providerName: providerName(record.providerId)
    });

  const handleSelectModelSpec = (spec?: ModelSpecView) => {
    if (!spec) return;
    // Protocol seed is owned by the route graph; list edit modal has no protocol section.
    message.success(`已选择平台标准模型 ${spec.baseModelName}`);
  };

  useEffect(() => {
    queryFormRef.current?.setFieldsValue({
      keyword: tableState.search ?? '',
      providerId: selectedProviderFilter,
      status: modelFilters.status,
      modelSource: modelFilters.modelSource
    });
  }, [selectedProviderFilter, tableState.search, modelFilters.status, modelFilters.modelSource]);

  const openCreateCatalogPage = (draft?: ProviderModelDraft) => {
    const params = new URLSearchParams();
    if (draft) {
      params.set('create', 'provider-model');
      params.set('provider', draft.providerId);
      params.set('upstreamModelId', draft.upstreamModelId);
      if (draft.upstreamModelName) params.set('upstreamModelName', draft.upstreamModelName);
      if (draft.contextLength != null) params.set('contextLength', String(draft.contextLength));
    } else if (selectedProviderFilter !== 'all') {
      params.set('provider', selectedProviderFilter);
    }
    navigate(
      tenantRoute(
        routeTenantId || currentTenantId || '',
        'models/new',
        Object.fromEntries(params.entries())
      )
    );
  };

  const openCreateCatalogModal = () => openCreateCatalogPage();

  useEffect(() => {
    const draft = providerModelDraftFromSearchParams(searchParams);
    if (!draft || providersQuery.isLoading || providersQuery.error) {
      return;
    }
    if (!providersById.has(draft.providerId)) {
      message.error('未找到对应供应商，请从供应商页面重新加载模型列表');
      const next = new URLSearchParams(searchParams);
      next.delete('create');
      next.delete('upstreamModelId');
      next.delete('upstreamModelName');
      next.delete('contextLength');
      next.delete('provider');
      setSearchParams(next, { replace: true });
      return;
    }
    const params = new URLSearchParams();
    params.set('create', 'provider-model');
    params.set('provider', draft.providerId);
    params.set('upstreamModelId', draft.upstreamModelId);
    if (draft.upstreamModelName) params.set('upstreamModelName', draft.upstreamModelName);
    if (draft.contextLength != null) params.set('contextLength', String(draft.contextLength));
    navigate(
      tenantRoute(
        routeTenantId || currentTenantId || '',
        'models/new',
        Object.fromEntries(params.entries())
      ),
      {
        replace: true
      }
    );
  }, [
    currentTenantId,
    message,
    navigate,
    providersById,
    providersQuery.error,
    providersQuery.isLoading,
    routeTenantId,
    searchParams,
    setSearchParams
  ]);

  const openEditCatalogModal = (record: CatalogView) => {
    const reference = catalogReference(record);
    catalogForm.resetFields();
    catalogForm.setFieldsValue({
      publicModelId: reference?.defaultModelId,
      modelSpecId: record.modelSpecId ?? reference?.id,
      providerId: record.providerId,
      upstreamModelId: catalogVisibleModelID(record),
      upstreamModelName: record.upstreamModelName,
      baseModelName: record.baseModelName,
      ...assetLocalization({ ...record, name: record.name ?? record.displayName }),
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
    setCatalogModal({ open: true, record });
  };

  const closeCatalogModal = () => {
    setCatalogModal(CLOSED_CATALOG_MODAL);
    catalogForm.resetFields();
    setCheckingUpstreamModel(false);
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
        (model) => discoveredModelID(model) === upstreamModelID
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

      const displayNameMatch = upstreamModels.find(
        (model) => model.displayName?.trim() === upstreamModelID
      );
      if (displayNameMatch) {
        message.warning(`找到同名模型，但上游模型 ID 是 ${discoveredModelID(displayNameMatch)}`);
        return;
      }
      message.warning('未在上游模型列表中找到该 ID，仍可保存，请确认供应商支持该调用 ID');
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'errorFields' in err) {
        return;
      }
      message.error((err as Error).message || '上游模型校验失败');
    } finally {
      setCheckingUpstreamModel(false);
    }
  };

  const handleSaveCatalog = async () => {
    if (!catalogModal.record) return;
    let values: CatalogForm;
    try {
      values = await catalogForm.validateFields();
    } catch {
      return;
    }
    const payload = buildCatalogPayload(values, catalogModal.record);
    if (!payload) return;
    try {
      await updateCatalog.mutateAsync({ id: catalogModal.record.id, body: payload });
      message.success('模型已更新');
      closeCatalogModal();
    } catch (err) {
      message.error((err as Error).message || '保存失败');
    }
  };

  const buildCatalogPayload = (
    values: CatalogForm,
    record: CatalogView
  ): UpdateCatalogRequest | null => {
    const tiersPayload = buildModelPriceTiersPayload(
      values.priceTiers,
      values.priceUnit ?? DEFAULT_MODEL_PRICE_INPUT_UNIT
    );
    if (!tiersPayload) {
      message.error('请至少配置一档价格，且输入、输出分段区间均需连续');
      return null;
    }
    const { priceTiers, flat } = tiersPayload;
    const baseModelName =
      values.baseModelName?.trim() || localizedAsset(values, 'zh-CN').name.trim() || '';
    const modelIdentifier = values.upstreamModelId?.trim() || baseModelName;
    const upstreamModelName = values.upstreamModelName?.trim() || modelIdentifier;
    const displayName =
      localizedAsset(values, 'zh-CN').name.trim() || baseModelName || modelIdentifier;
    return {
      ...assetLocalization(values),
      webSearchEnabled: values.webSearchEnabled ?? record.webSearchEnabled ?? true,
      inferencePricing: normalizeInferencePricing(
        values.inferencePricing ?? record.inferencePricing
      ),
      providerId: values.providerId ?? '',
      modelSpecId: values.modelSpecId,
      upstreamModelId: modelIdentifier,
      upstreamModelName,
      baseModelName: baseModelName || modelIdentifier,
      displayName,
      modelVendor: values.modelVendor?.trim() || undefined,
      modelTypes: values.modelTypes ?? [],
      modelFeatures: values.capabilities ?? [],
      protocolCapabilities: capabilitiesForDeclaredProtocols(
        values.protocolCapabilities ?? record.protocolCapabilities
      ),
      contextLength: parseCatalogContextLength(values.contextLength),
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
      priceTiers: priceTiers,
      status: record.status
    };
  };

  const handleDeleteCatalog = (record: CatalogView) => {
    const affectedGrants = grants.filter((grant) => grant.modelCatalogId === record.id);
    highImpact.confirm(
      {
        title: `删除模型 ${record.displayName}?`,
        okText: '确认删除',
        subject: record.displayName,
        impact: [
          '删除后该模型将不能再被实例网关解析，新建实例和网关调用都会失去该模型入口。',
          `将级联撤销授权：${affectedGrants.length} 条`
        ],
        recoverability: '该操作不可恢复。',
        auditNote: '删除记录将保留用于后续追踪。'
      },
      async () => {
        try {
          await deleteCatalog.mutateAsync(record.id);
          message.success('已删除');
        } catch (err) {
          message.error((err as Error).message || '删除失败');
        }
      }
    );
  };

  const handleToggleCatalogStatus = (record: CatalogView, checked: boolean) => {
    const nextStatus: CatalogView['status'] = checked ? 'enabled' : 'disabled';
    if (nextStatus === record.status) return;
    const action = nextStatus === 'enabled' ? '启用' : '停用';

    highImpact.confirm(
      {
        title: `${action}模型 ${record.displayName}?`,
        okText: `确认${action}`,
        tone: nextStatus === 'enabled' ? 'warning' : 'danger',
        subject: record.displayName,
        impact:
          nextStatus === 'enabled'
            ? '启用后，该模型可重新被授权用户调用。'
            : '停用后，该模型将暂时不能被网关解析。',
        recoverability:
          nextStatus === 'enabled'
            ? '可再次停用，不会修改模型配置。'
            : '不会删除模型配置，可重新启用。',
        auditNote: '状态变更将写入审计记录。'
      },
      async () => {
        setStatusToggleModelId(record.id);
        try {
          await updateCatalog.mutateAsync({
            id: record.id,
            body: catalogPayloadFromRecord(record, nextStatus)
          });
          message.success(nextStatus === 'enabled' ? '已启用' : '已停用');
        } catch (err) {
          message.error((err as Error).message || '状态更新失败');
        } finally {
          setStatusToggleModelId(undefined);
        }
      }
    );
  };

  const enableTenantGrant = async (record: CatalogView) => {
    if (!currentTenantId) {
      message.error('无法获取当前租户 ID，请重新登录后重试');
      return;
    }
    if (tenantGrantsByCatalogId.has(record.id)) return;
    setGrantToggleModelId(record.id);
    try {
      await createGrant.mutateAsync({
        modelCatalogId: record.id,
        scope: 'tenant',
        subjectId: currentTenantId
      });
      message.success('已设为全员可用');
    } catch (err) {
      message.error((err as Error).message || '设置失败');
    } finally {
      setGrantToggleModelId(undefined);
    }
  };

  const disableTenantGrant = (record: CatalogView, grant: GrantView) => {
    highImpact.confirm(
      {
        title: `关闭 ${record.displayName} 的全员可用?`,
        okText: '确认关闭',
        tone: 'warning',
        subject: record.displayName,
        impact: ['关闭后，租户全员将不再默认拥有该模型。', '已单独授权的成员不受影响。'],
        recoverability: '可再次打开全员可用开关恢复。',
        auditNote: '该变更会写入审计记录，便于追踪授权范围调整。'
      },
      async () => {
        setGrantToggleModelId(record.id);
        try {
          await deleteGrant.mutateAsync(grant.id);
          message.success('已关闭全员可用');
        } catch (err) {
          message.error((err as Error).message || '关闭失败');
          throw err;
        } finally {
          setGrantToggleModelId(undefined);
        }
      }
    );
  };

  const handleToggleTenantGrant = (record: CatalogView, checked: boolean) => {
    const grant = tenantGrantsByCatalogId.get(record.id);
    if (checked) {
      void enableTenantGrant(record);
      return;
    }
    if (grant) {
      disableTenantGrant(record, grant);
    }
  };

  const handleModelQuery = (values: ModelQueryForm) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries({
      status: values.status,
      modelSource: values.modelSource
    })) {
      if (value && value !== 'all') next.set(key, value);
      else next.delete(key);
    }
    const providerID = values.providerId ?? 'all';
    if (providerID === 'all') {
      next.delete('provider');
    } else {
      next.set('provider', providerID);
    }
    const keyword = values.keyword?.trim();
    if (keyword) {
      next.set('q', keyword);
    } else {
      next.delete('q');
    }
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const resetModelQuery = () => {
    queryFormRef.current?.setFieldsValue({
      keyword: undefined,
      providerId: 'all',
      status: 'all',
      modelSource: 'all'
    });
    const next = new URLSearchParams(searchParams);
    next.delete('provider');
    next.delete('status');
    next.delete('modelSource');
    next.delete('q');
    next.delete('page');
    next.delete('sort');
    next.delete('order');
    setSearchParams(next, { replace: true });
  };

  const stopRowNavigate = (event: MouseEvent) => {
    event.stopPropagation();
  };

  const openModelDetail = (record: CatalogView) => {
    const tenantId = routeTenantId || currentTenantId;
    if (!tenantId) {
      message.error('无法打开模型详情：缺少租户上下文');
      return;
    }
    openModelDetailInNewTab(tenantId, record.id);
  };

  const modelColumns: ProColumns<CatalogView>[] = [
    {
      title: '关键词',
      dataIndex: 'keyword',
      key: 'keyword',
      hideInTable: true,
      order: 4,
      fieldProps: {
        allowClear: true,
        prefix: <Search size={15} aria-hidden />,
        placeholder: '模型名称、调用 ID 或供应商'
      }
    },
    {
      title: '模型',
      dataIndex: 'displayName',
      key: 'displayName',
      search: false,
      sorter: true,
      fixed: isWide ? 'left' : undefined,
      ...(isNarrow ? {} : { width: '20%' }),
      render: (_dom, record) => (
        <Space orientation="vertical" size={2} className="model-display-cell">
          <Text strong ellipsis={{ tooltip: record.displayName }}>
            {record.displayName}
          </Text>
          {catalogDefault.data?.modelCatalogId === record.id && <Tag color="blue">默认模型</Tag>}
          <Text
            type="secondary"
            copyable={{ text: record.modelId }}
            ellipsis={{ tooltip: record.modelId }}
          >
            {record.modelId}
          </Text>
          {isNarrow ? (
            <Text type="secondary" ellipsis={{ tooltip: providerName(record.providerId) }}>
              {providerName(record.providerId)}
            </Text>
          ) : null}
        </Space>
      )
    },
    {
      title: '供应商',
      dataIndex: 'providerId',
      key: 'providerId',
      valueType: 'select',
      order: 3,
      ...(isNarrow ? {} : { width: '11%' }),
      responsive: ['md'],
      fieldProps: {
        options: providerFilterOptions,
        showSearch: true,
        optionFilterProp: 'searchLabel',
        allowClear: false
      },
      render: (_dom, record) => (
        <Space size={8} wrap={false} className="admin-table-identity-cell">
          <BrandLogoAvatar
            logo={providerLogo(record.providerId)}
            label={providerName(record.providerId)}
            className="admin-brand-logo admin-brand-logo-sm"
            imgClassName="admin-brand-logo-img"
            fallbackClassName="admin-brand-logo-fallback"
          />
          <Text ellipsis={{ tooltip: providerName(record.providerId) }}>
            {providerName(record.providerId)}
          </Text>
        </Space>
      )
    },
    {
      title: '能力与上下文',
      dataIndex: 'contextLength',
      key: 'contextLength',
      search: false,
      sorter: true,
      ...(isNarrow ? {} : { width: '16%' }),
      responsive: ['lg'],
      render: (_dom, record) => (
        <Space orientation="vertical" size={4} className="model-plugin-cell">
          <Text type="secondary">上下文 {formatModelContextWindow(record.contextLength)}</Text>
          <GlobalTagList tags={modelDisplayTags(record)} max={isNarrow ? 2 : 5} size="small" />
        </Space>
      )
    },
    {
      title: `定价 ${priceDisplayUnit === '1m' ? '/1M' : '/1K'}`,
      key: 'pricing',
      search: false,
      ...(isNarrow ? {} : { width: '13%' }),
      responsive: ['md'],
      render: (_dom, record) => (
        <ModelPriceCell record={record} priceDisplayUnit={priceDisplayUnit} />
      )
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      valueType: 'select',
      order: 2,
      sorter: true,
      ...(isNarrow ? {} : { width: '8%' }),
      valueEnum: {
        all: { text: '全部状态' },
        enabled: { text: '启用' },
        disabled: { text: '停用' }
      },
      render: (_dom, record) => {
        const enabled = record.status === 'enabled';
        return (
          <span onClick={stopRowNavigate}>
            <Switch
              size="small"
              checked={enabled}
              {...(isNarrow ? {} : { checkedChildren: '启用', unCheckedChildren: '停用' })}
              loading={statusToggleModelId === record.id}
              aria-label={`${record.displayName}，当前${enabled ? '已启用' : '已停用'}，点击${
                enabled ? '停用' : '启用'
              }`}
              onChange={(checked) => handleToggleCatalogStatus(record, checked)}
            />
          </span>
        );
      }
    },
    {
      title: '来源',
      dataIndex: 'modelSource',
      key: 'modelSource',
      valueType: 'select',
      order: 1,
      ...(isNarrow ? {} : { width: '6%' }),
      valueEnum: {
        all: { text: '全部来源' },
        open: { text: '开源' },
        closed: { text: '闭源' },
        unknown: { text: '未知' }
      },
      render: (_dom, record) => <ModelSourceTag source={record.modelSource} />
    },
    {
      title: '全员可用',
      key: 'tenantGrant',
      search: false,
      ...(isNarrow ? {} : { width: '8%' }),
      responsive: ['lg'],
      render: (_dom, record) => (
        <span onClick={stopRowNavigate}>
          <Switch
            size="small"
            checked={tenantGrantsByCatalogId.has(record.id)}
            {...(isNarrow ? {} : { checkedChildren: '是', unCheckedChildren: '否' })}
            loading={grantsQuery.isLoading || grantToggleModelId === record.id}
            disabled={!currentTenantId}
            aria-label={`${record.displayName} 全员可用`}
            onChange={(checked) => handleToggleTenantGrant(record, checked)}
          />
        </span>
      )
    },
    {
      title: '操作',
      key: 'actions',
      valueType: 'option',
      search: false,
      fixed: isWide ? 'right' : undefined,
      ...(isNarrow ? {} : { width: '18%' }),
      render: (_dom, record) => (
        <span onClick={stopRowNavigate}>
          <TableActionGroup
            className="tenant-model-row-actions"
            maxVisible={actionMaxVisible}
            actions={[
              {
                key: 'edit',
                label: '编辑',
                ariaLabel: '编辑',
                onClick: () => openEditCatalogModal(record)
              },
              {
                key: 'view-requests',
                label: '查看请求',
                type: 'link',
                ariaLabel: `查看模型 ${record.displayName} 的网关请求`,
                onClick: () => {
                  const tenantId = routeTenantId || currentTenantId;
                  if (!tenantId) {
                    message.warning('无法确定当前工作区');
                    return;
                  }
                  const q = record.modelId?.trim() || record.upstreamModelId?.trim();
                  if (!q) {
                    message.warning('该模型缺少可筛选的调用标识');
                    return;
                  }
                  navigate(gatewayRequestTracesPath(tenantId, { q }));
                }
              },
              {
                key: 'delete',
                label: '删除',
                ariaLabel: '删除',
                danger: true,
                onClick: () => handleDeleteCatalog(record)
              },
              {
                key: 'default',
                label: catalogDefault.data?.modelCatalogId === record.id ? '默认模型' : '设为默认',
                ariaLabel: `将 ${record.displayName} 设为模型库默认模型`,
                disabled:
                  record.status !== 'enabled' ||
                  setCatalogDefault.isPending ||
                  catalogDefault.data?.modelCatalogId === record.id,
                onClick: async () => {
                  try {
                    await setCatalogDefault.mutateAsync(record.id);
                    message.success('已设为模型库默认模型；已有个人选择不变');
                  } catch (error) {
                    message.error((error as Error).message || '设置失败');
                  }
                }
              }
            ]}
          />
        </span>
      )
    }
  ];

  return (
    <ProPageContainer
      surface="admin"
      className="tenant-models-page"
      style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      {highImpact.node}
      <DataProTable<CatalogView, ModelQueryForm>
        rowKey="id"
        className="tenant-models-table"
        columns={modelColumns}
        dataSource={catalogTableQuery.error ? [] : tableCatalog}
        loading={catalogTableQuery.isLoading}
        listTitle="模型列表"
        total={catalogTotal}
        columnsStateKey="tenant-model-catalog-protable-v2"
        loadError={
          catalogTableQuery.error
            ? {
                message: '模型列表加载失败',
                onRetry: () => {
                  void catalogTableQuery.refetch();
                }
              }
            : null
        }
        onRow={(record) => ({
          onClick: () => openModelDetail(record),
          style: { cursor: 'pointer' }
        })}
        formRef={queryFormRef}
        form={{
          initialValues: {
            keyword: tableState.search,
            providerId: selectedProviderFilter,
            status: modelFilters.status,
            modelSource: modelFilters.modelSource
          }
        }}
        onSubmit={handleModelQuery}
        onReset={resetModelQuery}
        options={{
          reload: () => {
            void catalogTableQuery.refetch();
          }
        }}
        toolBarRender={() => {
          const createButton = (
            <Button
              key="create"
              type="primary"
              aria-label="添加模型"
              icon={<Plus size={14} aria-hidden />}
              onClick={openCreateCatalogModal}
            >
              {screens.sm ? '添加模型' : null}
            </Button>
          );

          if (isNarrow) {
            return [
              <Dropdown
                key="more"
                trigger={['click']}
                menu={{
                  selectable: true,
                  selectedKeys: [`price-${priceDisplayUnit}`],
                  items: [
                    { key: 'providers', label: '供应商配置' },
                    { type: 'divider' },
                    {
                      type: 'group',
                      label: '价格单位',
                      children: [
                        { key: 'price-1k', label: '每 1K tokens' },
                        { key: 'price-1m', label: '每 1M tokens' }
                      ]
                    }
                  ],
                  onClick: ({ key }) => {
                    if (key === 'providers') {
                      navigate(tenantRoute(routeTenantId || currentTenantId || '', 'endpoints'));
                    } else if (key === 'price-1k') {
                      setPriceDisplayUnit('1k');
                    } else if (key === 'price-1m') {
                      setPriceDisplayUnit('1m');
                    }
                  }
                }}
              >
                <Button aria-label="更多页面操作" icon={<MoreHorizontal size={16} aria-hidden />} />
              </Dropdown>,
              createButton
            ];
          }

          return [
            <ModelPriceUnitSwitch
              key="price-unit"
              value={priceDisplayUnit}
              onChange={setPriceDisplayUnit}
            />,
            <Button
              key="providers"
              onClick={() =>
                navigate(tenantRoute(routeTenantId || currentTenantId || '', 'endpoints'))
              }
            >
              供应商配置
            </Button>,
            createButton
          ];
        }}
        pagination={{
          current: catalogTableQuery.data?.pagination?.current ?? tableState.page,
          pageSize: catalogTableQuery.data?.pagination?.pageSize ?? tableState.pageSize,
          total: catalogTotal
        }}
        onChange={(pagination, _filters, sorter) => {
          const activeSorter = Array.isArray(sorter) ? sorter.find((item) => item.order) : sorter;
          const field = activeSorter?.field;
          const sort =
            typeof activeSorter?.columnKey === 'string'
              ? activeSorter.columnKey
              : typeof field === 'string'
                ? field
                : undefined;
          const order =
            activeSorter?.order === 'ascend'
              ? 'asc'
              : activeSorter?.order === 'descend'
                ? 'desc'
                : undefined;
          setTableState({
            page: pagination.current ?? tableState.page,
            pageSize: pagination.pageSize ?? tableState.pageSize,
            sort,
            order
          });
        }}
        locale={{
          emptyText: activeProvider
            ? `${activeProvider.name} 暂无模型，可从供应商配置中添加`
            : '暂无模型，请添加模型'
        }}
      />

      <Modal
        title="编辑渠道模型"
        open={catalogModal.open}
        overlaySize="full"
        className="admin-form-modal"
        onCancel={closeCatalogModal}
        onOk={handleSaveCatalog}
        confirmLoading={updateCatalog.isPending}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <ModelCatalogForm<CatalogForm>
          form={catalogForm}
          priceMode="tiers"
          providerOptions={catalogProviderOptions}
          modelSpecs={modelSpecsQuery.data ?? []}
          providerPlaceholder="先在「API 与供应商」接入"
          configSubtitle="选择供应商，并填写该渠道实际接受的模型 ID 与名称。"
          checkingModel={checkingUpstreamModel}
          onCheckModel={handleCheckUpstreamModel}
          onModelSpecChange={(_modelSpecId, spec) => handleSelectModelSpec(spec)}
          sections={['asset', 'channel', 'pricing'] as const}
        />
      </Modal>
    </ProPageContainer>
  );
}

export function capabilitiesForDeclaredProtocols(
  capabilities: CatalogForm['protocolCapabilities'],
  declared?: readonly ModelProtocol[]
): Partial<Record<ModelProtocol, ModelProtocolCapability>> {
  const result: Partial<Record<ModelProtocol, ModelProtocolCapability>> = {};
  const protocols =
    declared && declared.length > 0
      ? declared
      : (Object.keys(capabilities ?? {}) as ModelProtocol[]);
  for (const protocol of protocols) {
    const plugin = capabilities?.[protocol];
    if (!plugin) continue;
    const normalized = {
      ...plugin,
      evidence: plugin.evidence?.trim() || undefined
    };
    if (Object.values(normalized).some((value) => value !== undefined)) {
      result[protocol] = normalized;
    }
  }
  return result;
}

function catalogVisibleModelID(record: Pick<CatalogView, 'modelId' | 'upstreamModelId'>) {
  return record.upstreamModelId.trim() || record.modelId;
}

function discoveredModelID(model: DiscoveredProviderModel) {
  return (model.id || model.displayName || '').trim();
}

function parseCatalogContextLength(value?: string | number) {
  return parseTokenWindow(value) ?? 0;
}

function catalogPayloadFromRecord(
  record: CatalogView,
  status: CatalogView['status'] = record.status
): UpdateCatalogRequest {
  return {
    providerId: record.providerId,
    modelSpecId: record.modelSpecId,
    upstreamModelId: catalogVisibleModelID(record),
    upstreamModelName: record.upstreamModelName,
    baseModelName: record.baseModelName,
    displayName: record.displayName,
    modelVendor: record.modelVendor,
    modelTypes: record.modelTypes ?? [],
    modelFeatures: record.modelFeatures ?? [],
    protocolCapabilities: record.protocolCapabilities,
    webSearchEnabled: record.webSearchEnabled ?? true,
    inferencePricing: record.inferencePricing ?? {},
    contextLength: record.contextLength ?? 0,
    modelSource: record.modelSource ?? 'unknown',
    priceCurrency: record.priceCurrency,
    inputPriceCurrency: record.inputPriceCurrency ?? record.priceCurrency,
    outputPriceCurrency: record.outputPriceCurrency ?? record.priceCurrency,
    cachePriceCurrency: record.cachePriceCurrency ?? record.priceCurrency,
    inputPricePer1k: record.inputPricePer1k ?? record.inputPriceCentsPer1k / 100,
    outputPricePer1k: record.outputPricePer1k ?? record.outputPriceCentsPer1k / 100,
    implicitCacheHitPricePer1k:
      record.implicitCacheHitPricePer1k ?? record.implicitCacheHitPriceCentsPer1k / 100,
    explicitCacheReadPricePer1k:
      record.explicitCacheReadPricePer1k ?? record.explicitCacheReadPriceCentsPer1k / 100,
    cacheCreationPricePer1k:
      record.cacheCreationPricePer1k ?? record.explicitCacheCreate5mPriceCentsPer1k / 100,
    reasoningOutputPricePer1k: record.reasoningOutputPricePer1k ?? 0,
    imageOutputPricePer1k: record.imageOutputPricePer1k ?? 0,
    maxOutputTokens: record.maxOutputTokens ?? null,
    priceTiers: record.priceTiers,
    status
  };
}

function formatModelContextWindow(tokens?: string | number) {
  return formatTokenWindow(tokens);
}

function modelSourceLabel(source?: ModelSource) {
  if (source === 'open') return '开源';
  if (source === 'closed') return '闭源';
  return '未知';
}

function modelDisplayTags(record: CatalogView) {
  const nonSourceTagRefs = record.tagRefs?.filter(
    (tag) => tag.type !== 'source' && tag.type !== 'context'
  );
  if (nonSourceTagRefs?.length) {
    return nonSourceTagRefs;
  }
  return [...(record.modelTypes ?? []), ...(record.modelFeatures ?? [])].filter(
    (tag): tag is string => Boolean(tag)
  );
}

function ModelPriceUnitSwitch({
  value,
  onChange
}: {
  value: ModelPriceDisplayUnit;
  onChange: (value: ModelPriceDisplayUnit) => void;
}) {
  return (
    <Tooltip title="切换定价列的 Token 计价单位">
      <Switch
        className="model-price-unit-switch"
        checked={value === '1m'}
        checkedChildren="1M"
        unCheckedChildren="1K"
        aria-label="价格单位"
        onChange={(checked) => onChange(checked ? '1m' : '1k')}
      />
    </Tooltip>
  );
}

function ProviderOptionLabel({ name, logo }: { name: string; logo?: BrandLogoRecord }) {
  return (
    <span className="admin-provider-option-label">
      <BrandLogoAvatar
        logo={logo}
        label={name}
        className="admin-brand-logo admin-brand-logo-xs"
        imgClassName="admin-brand-logo-img"
        fallbackClassName="admin-brand-logo-fallback"
      />
      <span>{name}</span>
    </span>
  );
}

function ModelSourceTag({ source }: { source?: ModelSource }) {
  return <Tag>{modelSourceLabel(source)}</Tag>;
}

function ModelPriceCell({
  record,
  priceDisplayUnit
}: {
  record: CatalogView;
  priceDisplayUnit: ModelPriceDisplayUnit;
}) {
  const tierCount = record.priceTiers?.length ?? 0;
  const minorPer1k = (current: number | undefined, legacy: number) =>
    current === undefined ? legacy : Number(current) * 100;
  const primaryRows = [
    {
      label: '输入',
      value: formatModelTokenPrice(
        minorPer1k(record.inputPricePer1k, record.inputPriceCentsPer1k),
        record.inputPriceCurrency ?? record.priceCurrency,
        priceDisplayUnit
      )
    },
    {
      label: '输出',
      value: formatModelTokenPrice(
        minorPer1k(record.outputPricePer1k, record.outputPriceCentsPer1k),
        record.outputPriceCurrency ?? record.priceCurrency,
        priceDisplayUnit
      )
    }
  ];
  const detailRows = [
    ...(tierCount > 1
      ? [
          {
            label: '计价分段',
            value: `${tierCount} 档`
          }
        ]
      : []),
    {
      label: '隐式缓存命中',
      value: formatModelTokenPrice(
        minorPer1k(record.implicitCacheHitPricePer1k, record.implicitCacheHitPriceCentsPer1k),
        record.cachePriceCurrency ?? record.priceCurrency,
        priceDisplayUnit
      )
    },
    {
      label: '显式缓存读取',
      value: formatModelTokenPrice(
        minorPer1k(record.explicitCacheReadPricePer1k, record.explicitCacheReadPriceCentsPer1k),
        record.cachePriceCurrency ?? record.priceCurrency,
        priceDisplayUnit
      )
    },
    {
      label: '缓存创建',
      value: formatModelTokenPrice(
        minorPer1k(record.cacheCreationPricePer1k, record.explicitCacheCreate5mPriceCentsPer1k),
        record.inputPriceCurrency ?? record.priceCurrency,
        priceDisplayUnit
      )
    },
    ...(Number(record.reasoningOutputPricePer1k ?? 0) > 0
      ? [
          {
            label: '推理输出',
            value: formatModelTokenPrice(
              Number(record.reasoningOutputPricePer1k) * 100,
              record.outputPriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )
          }
        ]
      : []),
    ...(Number(record.imageOutputPricePer1k ?? 0) > 0
      ? [
          {
            label: '图片输出',
            value: formatModelTokenPrice(
              Number(record.imageOutputPricePer1k) * 100,
              record.outputPriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )
          }
        ]
      : [])
  ];
  return (
    <div className="model-price-cell">
      {primaryRows.map((row) => (
        <div key={row.label} className="model-price-row">
          <Text type="secondary">{row.label}</Text>
          <Text>{row.value}</Text>
        </div>
      ))}
      <Popover
        trigger="click"
        placement="leftTop"
        title="价格详情"
        classNames={{ root: 'model-price-popover' }}
        styles={{
          root: { width: 320, maxWidth: 'calc(100vw - 24px)' },
          container: { maxHeight: 'calc(100vh - 24px)', overflowY: 'auto' }
        }}
        getPopupContainer={() => document.body}
        destroyOnHidden
        content={
          <Descriptions size="small" column={1} colon={false} style={{ width: '100%' }}>
            {detailRows.map((row) => (
              <Descriptions.Item key={row.label} label={row.label}>
                {row.value}
              </Descriptions.Item>
            ))}
            {record.maxOutputTokens != null ? (
              <Descriptions.Item label="最大输出">
                {formatModelContextWindow(record.maxOutputTokens)} Tokens
              </Descriptions.Item>
            ) : null}
          </Descriptions>
        }
      >
        <Button type="link" size="small" aria-label="价格详情" style={{ width: 'fit-content' }}>
          价格详情
        </Button>
      </Popover>
    </div>
  );
}
