import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { copyTextToClipboard as copyText } from '@keeco/components/basic';
import { MarketDetailLayout } from './MarketDetailLayout';
import { useModelReferenceRevision } from '@keeco/shared/hooks/useCommunityModelHub';
import { ProCard } from '@keeco/components/advanced/ProControls';
import {
  Alert,
  App,
  BrandLoading,
  Button,
  Card,
  CatalogBrowseControls,
  CatalogViewControls,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  FloatButton,
  Form,
  Modal,
  QueryState,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  type FormInstance
} from '@keeco/components/basic';
import type { ColumnsType } from '@keeco/components/basic/types';
import {
  ArrowUp,
  BookOpen,
  Bot,
  Copy,
  Plus,
  Route,
  Server,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  apiBaseUrl as getApiBaseUrl,
  type ApiError,
  type AuthorizedModel,
  type ModelPriceTier,
  type ModelProtocol,
  type ModelProtocolCapability,
  type ModelSource,
  type ModelSpecView,
  type PriceCurrency,
  type ProtocolRouteEdge,
  type SelfMaasCatalogView,
  type SelfMaasProviderView
} from '@keeco/shared/api';
import { BrandLogoAvatar, resolveModelProviderLogo } from '@keeco/shared/branding';
import {
  DEFAULT_MODEL_PRICE_INPUT_UNIT,
  findModelProviderReference,
  findModelReference,
  findModelReferenceByPublicId,
  formatModelTokenPrice,
  formatTokenWindow,
  getModelReferenceProvider,
  MODEL_REFERENCE_PROVIDERS,
  modelhubDisplayMeta,
  modelhubDisplayName,
  modelReferenceContextLength,
  modelReferencePublicIdentifiers,
  normalizeProtocolRouteProtocol,
  parseTokenWindow,
  probeProtocolsFromRouteEdges,
  type ModelProviderReference,
  type ModelReference,
  type ModelReferenceModality
} from '@keeco/shared/domain';
import {
  useCreateSelfMaasModel,
  useCreateSelfMaasProvider,
  useDeleteSelfMaasModel,
  useDeleteSelfMaasProvider,
  useSelfMaasModels,
  useSelfMaasModelSpecs,
  useSelfMaasProviders,
  useSelfModels,
  useSelfProtocolRouteGraph,
  useUpdateSelfMaasModel,
  useUpdateSelfMaasProvider
} from '@keeco/shared/hooks';
import {
  buildModelPriceTiersPayload,
  buildProviderMutation,
  CatalogItem,
  catalogPriceFormValues,
  DataTable,
  defaultModelCatalogPriceTierValue,
  MODEL_PROTOCOL_OPTIONS,
  ModelCatalogForm,
  normalizeInferencePricing,
  ProPageContainer,
  ProtocolRouteGraphView,
  ProviderConfigFields,
  type ModelCatalogFormValues,
  type ProviderFormValues as SharedProviderFormValues
} from '@keeco/components/advanced';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import {
  buildApiSnippet,
  mediaRequestExample,
  type ApiLanguage,
  type ApiRequestExample
} from './maasApiExamples';

const { Paragraph, Text } = Typography;

/** Common publishers shown as shared-pool filters (agent catalog filter chips). */
const FEATURED_MODEL_AUTHORS = [
  { id: 'openai', label: 'OpenAI', match: ['openai', 'gpt'] },
  { id: 'anthropic', label: 'Anthropic', match: ['anthropic', 'claude'] },
  { id: 'google', label: 'Google', match: ['google', 'gemini', 'deepmind'] },
  {
    id: 'alibaba',
    get label() {
      return interfaceCopy('通义千问');
    },
    match: ['alibaba', 'qwen', 'aliyun', '百炼', '通义', 'dashscope']
  },
  { id: 'deepseek', label: 'DeepSeek', match: ['deepseek', '深度求索'] },
  { id: 'moonshot', label: 'Moonshot', match: ['moonshot', 'kimi', '月之暗面'] },
  {
    id: 'zhipu',
    get label() {
      return interfaceCopy('智谱');
    },
    match: ['zhipu', 'z.ai', 'glm', '智谱', 'bigmodel']
  },
  {
    id: 'bytedance',
    get label() {
      return interfaceCopy('豆包');
    },
    match: ['bytedance', 'doubao', '火山', 'volcengine', '方舟', 'byte']
  }
] as const;

type MaasScope = 'tenant' | 'personal';
type ProviderStatus = 'enabled' | 'warning' | 'disabled';
type ModelStatus = 'enabled' | 'disabled';
type ApiGatewayMode = 'self-session' | 'api-credential';
type ModelAuthorFilterId = 'all' | (typeof FEATURED_MODEL_AUTHORS)[number]['id'];

interface ModelAuthorOption {
  id: ModelAuthorFilterId;
  label: string;
}

interface MaasProvider {
  enterpriseProvided?: boolean;
  id: string;
  providerKey: string;
  name: string;
  baseUrl: string;
  status: ProviderStatus;
  scope: MaasScope;
  referenceProviderId?: string;
  sourceProviderId?: string;
  rpmLimit?: number | null;
  tpmLimit?: number | null;
  updatedAt?: string;
}

interface MaasModel {
  enterpriseProvided?: boolean;
  id: string;
  /** Tenant catalog UUID when scope is tenant; same as id for app-owned models. */
  modelCatalogId?: string;
  modelId: string;
  upstreamModelId?: string;
  upstreamModelName?: string;
  baseModelName?: string;
  displayName: string;
  modelVendor?: string;
  providerId: string;
  providerName: string;
  providerBaseUrl?: string;
  scope: MaasScope;
  publicModelId?: string;
  modelSpecId?: string;
  sourceModelId?: string;
  modelTypes: string[];
  capabilities: string[];
  nativeProtocols?: ModelProtocol[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  inferencePricing?: AuthorizedModel['inferencePricing'];
  webSearchEnabled?: boolean;
  contextLength: number;
  maxOutputTokens?: number | null;
  modelSource?: ModelSource;
  currency: PriceCurrency;
  inputPriceCentsPer1k: number;
  outputPriceCentsPer1k: number;
  cachePriceCentsPer1k?: number;
  inputPricePer1k?: number;
  outputPricePer1k?: number;
  implicitCacheHitPricePer1k?: number;
  explicitCacheReadPricePer1k?: number;
  cacheCreationPricePer1k?: number;
  reasoningOutputPricePer1k?: number;
  imageOutputPricePer1k?: number;
  priceTiers?: ModelPriceTier[];
  rpmLimit?: number | null;
  tpmLimit?: number | null;
  status: ModelStatus;
}

export function modelDocumentationHref(
  model: Pick<MaasModel, 'modelCatalogId' | 'modelId'>
): string {
  return `/docs/app/models?model=${encodeURIComponent(model.modelCatalogId || model.modelId)}`;
}

interface ProviderFormValues extends SharedProviderFormValues {
  referenceProviderId?: string;
  sourceProviderId?: string;
}

interface ModelFormValues extends ModelCatalogFormValues {
  sourceModelId?: string;
}

const MODEL_CATALOG_PAGE_SIZE = 12;

export type MaasPageView = 'catalog' | 'personal' | 'detail';

interface MaasPageProps {
  localCatalog?: boolean;
  view?: MaasPageView;
  embedded?: boolean;
}

export default function MaasPage({
  view = 'catalog',
  embedded = false,
  localCatalog = false
}: MaasPageProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message, modal } = App.useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const modelHubRevision = useModelReferenceRevision();
  const signedIn = useSignedIn();
  const selfModels = useSelfModels({ enabled: signedIn, allOperations: true });
  const selfMaasProviders = useSelfMaasProviders({ enabled: signedIn });
  const selfMaasModels = useSelfMaasModels({ enabled: signedIn });
  const selfMaasModelSpecs = useSelfMaasModelSpecs({ enabled: signedIn });
  const createSelfMaasProvider = useCreateSelfMaasProvider();
  const updateSelfMaasProvider = useUpdateSelfMaasProvider();
  const deleteSelfMaasProvider = useDeleteSelfMaasProvider();
  const createSelfMaasModel = useCreateSelfMaasModel();
  const updateSelfMaasModel = useUpdateSelfMaasModel();
  const deleteSelfMaasModel = useDeleteSelfMaasModel();
  const [searchText, setSearchText] = useState('');
  const deferredSearch = useDeferredValue(searchText);
  const [activeAuthorFilter, setActiveAuthorFilter] = useState<ModelAuthorFilterId>('all');
  const [catalogSort, setCatalogSort] = useState<'default' | 'name' | 'context'>('default');
  const [catalogLayout, setCatalogLayout] = useState<'list' | 'grid'>('list');
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [visibleModelCount, setVisibleModelCount] = useState(MODEL_CATALOG_PAGE_SIZE);
  const discoverModelsCountRef = useRef(0);
  const loadMoreObserverRef = useRef<IntersectionObserver | null>(null);
  const [apiDrawerModel, setApiDrawerModel] = useState<MaasModel | null>(null);
  const [routeGraphDrawerModel, setRouteGraphDrawerModel] = useState<MaasModel | null>(null);
  const [routeGraphDrawerReady, setRouteGraphDrawerReady] = useState(false);
  const [editingProvider, setEditingProvider] = useState<MaasProvider | null>(null);
  const [editingModel, setEditingModel] = useState<MaasModel | null>(null);
  const [providerForm] = Form.useForm<ProviderFormValues>();
  const [modelForm] = Form.useForm<ModelFormValues>();

  const tenantAuthorizedModels = selfModels.data ?? [];

  const tenantProviders = useMemo(
    () => createTenantProviders(tenantAuthorizedModels),
    [tenantAuthorizedModels]
  );
  const tenantModels = useMemo(
    () => tenantAuthorizedModels.map(mapAuthorizedModel),
    [tenantAuthorizedModels]
  );
  const personalProviders = useMemo(
    () => (selfMaasProviders.data ?? []).map(mapSelfMaasProvider),
    [selfMaasProviders.data]
  );
  const personalModels = useMemo(
    () => (selfMaasModels.data ?? []).map(mapSelfMaasModel),
    [selfMaasModels.data]
  );
  const allProviders = useMemo(
    () => [...tenantProviders, ...personalProviders],
    [personalProviders, tenantProviders]
  );
  const allModels = useMemo(
    () => resolvePersonalProviderNames([...tenantModels, ...personalModels], allProviders),
    [allProviders, personalModels, tenantModels]
  );
  const providerReferenceOptions = useMemo(
    () =>
      MODEL_REFERENCE_PROVIDERS.map((provider) => ({
        value: provider.id,
        label: <ProviderReferenceOption provider={provider} />,
        searchText: [
          provider.name,
          provider.company,
          ...provider.aliases,
          ...provider.baseUrls
        ].join(' ')
      })),
    [modelHubRevision]
  );
  const modelMatchesSearch = useMemo(() => {
    const keyword = deferredSearch.trim().toLowerCase();
    return (model: MaasModel) => {
      if (!keyword) return true;
      const reference = maasModelReference(model);
      const author = resolveModelAuthor(model, reference);
      return [
        model.modelId,
        model.publicModelId,
        model.displayName,
        model.modelVendor,
        model.providerName,
        author.label,
        reference?.displayName,
        reference?.defaultModelId,
        reference?.publisher,
        ...model.modelTypes,
        ...model.capabilities
      ]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    };
  }, [deferredSearch]);

  const mineModels = useMemo(
    () => allModels.filter((model) => model.scope === 'personal' && modelMatchesSearch(model)),
    [allModels, modelMatchesSearch]
  );
  const discoverModels = useMemo(() => {
    return allModels
      .filter((model) => {
        if (model.scope !== 'tenant' || !modelMatchesSearch(model)) return false;
        if (activeAuthorFilter === 'all') return true;
        return resolveModelAuthor(model).id === activeAuthorFilter;
      })
      .sort((left, right) =>
        catalogSort === 'name'
          ? left.displayName.localeCompare(right.displayName, interfaceLocale())
          : catalogSort === 'context'
            ? right.contextLength - left.contextLength ||
              left.displayName.localeCompare(right.displayName, interfaceLocale())
            : 0
      );
  }, [activeAuthorFilter, allModels, catalogSort, modelMatchesSearch]);

  const authorFilterOptions = useMemo<ModelAuthorOption[]>(
    () => [
      { id: 'all', label: interfaceCopy('全部') },
      ...FEATURED_MODEL_AUTHORS.map((author) => ({ id: author.id, label: author.label }))
    ],
    [interfaceLanguage]
  );

  useEffect(() => {
    setVisibleModelCount(MODEL_CATALOG_PAGE_SIZE);
  }, [deferredSearch, activeAuthorFilter, catalogSort]);

  discoverModelsCountRef.current = discoverModels.length;

  const bindLoadMoreSentinel = (node: HTMLDivElement | null) => {
    loadMoreObserverRef.current?.disconnect();
    loadMoreObserverRef.current = null;
    if (!node) return;

    const scrollRoot =
      (node.closest('.app-page-container-scrollable') as HTMLElement | null) ?? null;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleModelCount((current) => {
          const total = discoverModelsCountRef.current;
          if (current >= total) return current;
          return Math.min(current + MODEL_CATALOG_PAGE_SIZE, total);
        });
      },
      {
        root: scrollRoot,
        rootMargin: '160px 0px',
        threshold: 0
      }
    );

    loadMoreObserverRef.current = observer;
    observer.observe(node);
  };

  useEffect(() => {
    return () => {
      loadMoreObserverRef.current?.disconnect();
      loadMoreObserverRef.current = null;
    };
  }, []);

  useEffect(() => {
    const rawSection = location.hash.replace(/^#maas-/, '');
    const section = rawSection === 'config' || rawSection === 'overview' ? 'catalog' : rawSection;
    if (!['catalog', 'access'].includes(section)) return;
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      document.getElementById(`maas-${section}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    });
  }, [location.hash]);

  const providerOptions = allProviders.map((provider) => ({
    value: provider.id,
    label: <ProviderSelectLabel provider={provider} />,
    searchLabel: `${provider.name} ${provider.providerKey} ${scopeLabel(provider.scope)}`
  }));
  const modelSourceOptions = allModels.map((model) => ({
    value: model.id,
    label: <ModelSelectLabel model={model} models={allModels} showModelId />,
    searchLabel: `${model.displayName} ${model.modelId} ${model.modelVendor ?? ''} ${model.providerName} ${scopeLabel(model.scope)}`
  }));

  const providerColumns: ColumnsType<MaasProvider> = [
    {
      title: interfaceCopy('供应商'),
      dataIndex: 'name',
      render: (name: string, record) => (
        <Space align="start" size={10}>
          <MaasBrandLogo
            label={name}
            candidates={[record.baseUrl]}
            className="maas-provider-logo"
          />
          <Space orientation="vertical" size={2}>
            <Space wrap size={6}>
              <Text strong>{name}</Text>
              <ScopeTag scope={record.scope} />
              <EnterpriseResourceMark enterprise={record.enterpriseProvided === true} />
            </Space>
            <Text type="secondary">{record.providerKey}</Text>
          </Space>
        </Space>
      )
    },
    {
      title: 'Base URL',
      dataIndex: 'baseUrl',
      render: (value: string) => <Text copyable={{ text: value }}>{value}</Text>
    },
    {
      title: interfaceCopy('限流'),
      render: (_, record) => renderRateLimit(record.rpmLimit, record.tpmLimit)
    },
    {
      title: interfaceCopy('状态'),
      dataIndex: 'status',
      render: (status: ProviderStatus) => providerStatusTag(status)
    },
    {
      title: interfaceCopy('操作'),
      width: 88,
      render: (_, record) => (
        <Space className="maas-table-actions" wrap size={6}>
          {record.scope === 'personal' && (
            <>
              <Tooltip title={interfaceCopy('编辑个人供应商')}>
                <Button
                  aria-label={interfaceCopy('编辑个人供应商')}
                  className="maas-card-tool-button maas-card-tool-secondary"
                  icon={<SlidersHorizontal size={15} />}
                  onClick={() => openProviderModal(record.id)}
                  size="small"
                  type="text"
                />
              </Tooltip>
              <Tooltip title={interfaceCopy('删除个人供应商')}>
                <Button
                  aria-label={interfaceCopy('删除个人供应商')}
                  className="maas-card-tool-button maas-card-tool-danger"
                  danger
                  icon={<Trash2 size={15} />}
                  onClick={() => confirmDeleteProvider(record)}
                  size="small"
                  type="text"
                />
              </Tooltip>
            </>
          )}
        </Space>
      )
    }
  ];
  const modelColumns: ColumnsType<MaasModel> = [
    {
      title: interfaceCopy('模型'),
      dataIndex: 'displayName',
      render: (_value, record) => (
        <Space align="start" size={10}>
          <MaasBrandLogo
            label={modelLogoLabel(record)}
            candidates={modelLogoCandidates(record, maasModelReference(record))}
            className="maas-provider-logo"
          />
          <Space orientation="vertical" size={2}>
            <Text strong>{record.displayName}</Text>
            <Text type="secondary" copyable={{ text: record.modelId }}>
              {record.modelId}
            </Text>
          </Space>
        </Space>
      )
    },
    {
      title: interfaceCopy('供应商'),
      dataIndex: 'providerName'
    },
    {
      title: interfaceCopy('上下文'),
      dataIndex: 'contextLength',
      render: (value: number) => formatContextLength(value)
    },
    {
      title: interfaceCopy('状态'),
      dataIndex: 'status',
      render: (status: ModelStatus) => (
        <Tag color={status === 'enabled' ? 'green' : 'default'}>
          {status === 'enabled' ? interfaceCopy('可调用') : interfaceCopy('已停用')}
        </Tag>
      )
    },
    {
      title: interfaceCopy('操作'),
      width: 88,
      render: (_, record) => (
        <Space className="maas-table-actions" wrap size={6}>
          <Tooltip title={interfaceCopy('编辑个人模型')}>
            <Button
              aria-label={interfaceCopy('编辑个人模型')}
              className="maas-card-tool-button maas-card-tool-secondary"
              icon={<SlidersHorizontal size={15} />}
              onClick={() => openModelModal(record)}
              size="small"
              type="text"
            />
          </Tooltip>
          <Tooltip title={interfaceCopy('删除个人模型')}>
            <Button
              aria-label={interfaceCopy('删除个人模型')}
              className="maas-card-tool-button maas-card-tool-danger"
              danger
              icon={<Trash2 size={15} />}
              onClick={() => confirmDeleteModel(record)}
              size="small"
              type="text"
            />
          </Tooltip>
        </Space>
      )
    }
  ];

  async function handleCreateProvider(values: ProviderFormValues) {
    const payload = buildProviderMutation(values);
    try {
      if (editingProvider) {
        await updateSelfMaasProvider.mutateAsync({
          id: editingProvider.id,
          body: {
            name: payload.name,
            baseUrl: payload.baseUrl,
            apiKey: payload.apiKey || undefined,
            rpmLimit: payload.rpmLimit,
            tpmLimit: payload.tpmLimit
          }
        });
        void message.success('个人供应商已更新');
      } else {
        if (!payload.apiKey) {
          void message.error('请输入供应商 API Key');
          return;
        }
        await createSelfMaasProvider.mutateAsync({
          providerKey: payload.providerKey,
          name: payload.name,
          baseUrl: payload.baseUrl,
          apiKey: payload.apiKey,
          rpmLimit: payload.rpmLimit,
          tpmLimit: payload.tpmLimit
        });
        void message.success('自建供应商已创建');
      }
      providerForm.resetFields();
      setEditingProvider(null);
      setProviderModalOpen(false);
    } catch (err) {
      void message.error((err as Error).message || '个人供应商保存失败');
    }
  }

  async function handleCreateModel(values: ModelFormValues) {
    const provider = allProviders.find((item) => item.id === values.providerId);
    const reference = findModelReferenceByPublicId(values.publicModelId);
    const sourceModel = allModels.find((model) => model.id === values.sourceModelId);
    const modelSpec = (selfMaasModelSpecs.data ?? []).find(
      (spec) => spec.id === values.modelSpecId
    );
    if (!provider) {
      void message.error('请选择可用供应商');
      return;
    }
    if (!modelSpec) {
      void message.error('请选择有效的标准模型资产');
      return;
    }
    const tiersPayload = buildModelPriceTiersPayload(
      values.priceTiers,
      values.priceUnit ?? DEFAULT_MODEL_PRICE_INPUT_UNIT
    );
    if (!tiersPayload) {
      void message.error('请至少配置一档价格，且输入、输出分段区间均需连续');
      return;
    }
    const { priceTiers, flat } = tiersPayload;
    const upstreamModelId = values.upstreamModelId?.trim();
    const upstreamModelName = values.upstreamModelName?.trim();
    const baseModelName = modelSpec.baseModelName;
    const displayName = modelSpec.baseModelName;
    if (!upstreamModelId || !upstreamModelName || !baseModelName) {
      void message.error('请填写上游模型 ID 和上游模型名称');
      return;
    }
    const body = {
      providerId: provider.id,
      modelSpecId: values.modelSpecId,
      upstreamModelId,
      upstreamModelName,
      baseModelName,
      displayName,
      modelVendor:
        modelSpec?.publisher ||
        modelSpec?.vendor ||
        values.modelVendor?.trim() ||
        (reference ? modelVendorFromReference(reference) : undefined) ||
        sourceModel?.modelVendor,
      modelTypes: modelSpec?.modelTypes?.length
        ? modelSpec.modelTypes
        : values.modelTypes?.length
          ? values.modelTypes
          : (reference?.modelTypes ?? sourceModel?.modelTypes ?? ['文本生成']),
      modelFeatures: modelSpec?.modelFeatures?.length
        ? modelSpec.modelFeatures
        : values.capabilities?.length
          ? values.capabilities
          : (reference?.capabilities ?? sourceModel?.capabilities ?? ['OpenAI-Compatible']),
      contextLength:
        modelSpec?.contextWindow ??
        parseTokenWindow(values.contextLength) ??
        (reference ? modelReferenceContextLength(reference) : undefined) ??
        sourceModel?.contextLength ??
        128_000,
      modelSource:
        modelSpec?.modelSource ??
        values.modelSource ??
        reference?.modelSource ??
        sourceModel?.modelSource ??
        'unknown',
      protocolCapabilities: editingModel?.protocolCapabilities ?? sourceModel?.protocolCapabilities,
      webSearchEnabled:
        values.webSearchEnabled ??
        editingModel?.webSearchEnabled ??
        sourceModel?.webSearchEnabled ??
        true,
      inferencePricing: normalizeInferencePricing(values.inferencePricing),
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
      priceTiers
    };
    try {
      if (editingModel) {
        await updateSelfMaasModel.mutateAsync({
          id: editingModel.id,
          body: {
            ...body,
            status: 'enabled'
          }
        });
        void message.success('个人模型已更新');
      } else {
        await createSelfMaasModel.mutateAsync(body);
        void message.success('自建模型已创建并授予当前用户');
      }
      modelForm.resetFields();
      setEditingModel(null);
      setModelModalOpen(false);
    } catch (err) {
      void message.error((err as Error).message || '个人模型保存失败');
    }
  }

  function openProviderModal(sourceProviderId?: string) {
    const sourceProvider = allProviders.find((provider) => provider.id === sourceProviderId);
    setEditingProvider(sourceProvider?.scope === 'personal' ? sourceProvider : null);
    providerForm.resetFields();
    providerForm.setFieldsValue({
      referenceProviderId:
        sourceProvider?.referenceProviderId ?? maasProviderReference(sourceProvider)?.id,
      sourceProviderId,
      providerKey:
        sourceProvider?.providerKey ??
        normalizedProviderKey(
          sourceProvider?.referenceProviderId || sourceProvider?.name || 'my-provider'
        ),
      name: sourceProvider?.scope === 'personal' ? sourceProvider.name : undefined,
      baseUrl: sourceProvider?.baseUrl ?? '',
      apiKey: '',
      rpmLimit: sourceProvider?.rpmLimit ?? 0,
      tpmLimit: sourceProvider?.tpmLimit ?? 0
    });
    setProviderModalOpen(true);
  }

  function openModelModal(source?: MaasModel) {
    setEditingModel(source?.scope === 'personal' ? source : null);
    const reference = source ? maasModelReference(source) : undefined;
    modelForm.resetFields();
    modelForm.setFieldsValue({
      publicModelId: source?.publicModelId ?? reference?.defaultModelId,
      modelSpecId: source?.modelSpecId ?? reference?.id,
      inferencePricing: source?.inferencePricing ?? {},
      webSearchEnabled: source?.webSearchEnabled ?? true,
      sourceModelId: source?.scope === 'personal' ? undefined : source?.id,
      name: { zh: source?.displayName ?? '' },
      upstreamModelName: source?.upstreamModelName ?? source?.displayName ?? '',
      baseModelName: source?.baseModelName ?? reference?.displayName ?? source?.displayName ?? '',
      modelVendor:
        source?.modelVendor ?? (reference ? modelVendorFromReference(reference) : undefined),
      upstreamModelId: source
        ? source.scope === 'personal'
          ? (source.upstreamModelId ?? source.modelId)
          : `my-${(source.upstreamModelId ?? source.modelId)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')}`
        : '',
      providerId: source?.providerId ?? allProviders[0]?.id,
      modelSource: reference?.modelSource ?? source?.modelSource ?? 'unknown',
      modelTypes: source?.modelTypes ?? ['文本生成'],
      capabilities: source?.capabilities ?? ['OpenAI-Compatible'],
      contextLength: formatTokenWindow(source?.contextLength ?? 128_000),
      ...(source
        ? catalogPriceFormValues({
            priceCurrency: source.currency,
            inputPriceCentsPer1k: source.inputPriceCentsPer1k,
            outputPriceCentsPer1k: source.outputPriceCentsPer1k,
            implicitCacheHitPriceCentsPer1k: source.cachePriceCentsPer1k,
            explicitCacheReadPriceCentsPer1k: source.cachePriceCentsPer1k,
            explicitCacheCreate5mPriceCentsPer1k: source.inputPriceCentsPer1k,
            explicitCacheCreate1hPriceCentsPer1k: source.inputPriceCentsPer1k,
            inputPricePer1k: source.inputPricePer1k,
            outputPricePer1k: source.outputPricePer1k,
            implicitCacheHitPricePer1k: source.implicitCacheHitPricePer1k,
            explicitCacheReadPricePer1k: source.explicitCacheReadPricePer1k,
            cacheCreationPricePer1k: source.cacheCreationPricePer1k,
            reasoningOutputPricePer1k: source.reasoningOutputPricePer1k,
            imageOutputPricePer1k: source.imageOutputPricePer1k,
            priceTiers: source.priceTiers
          })
        : {
            priceUnit: DEFAULT_MODEL_PRICE_INPUT_UNIT,
            priceTiers: [defaultModelCatalogPriceTierValue()]
          })
    });
    setModelModalOpen(true);
  }

  function confirmDeleteProvider(provider: MaasProvider) {
    if (provider.scope !== 'personal') {
      void message.warning('租户级供应商不可由个人删除');
      return;
    }

    const linkedModels = personalModels.filter((model) => model.providerId === provider.id);

    modal.confirm({
      title: interfaceCopy('删除个人供应商'),
      content:
        linkedModels.length > 0
          ? `将同时删除 ${linkedModels.length} 个关联个人模型：${linkedModels
              .map((model) => model.displayName)
              .join('、')}`
          : '该供应商删除后不可恢复。',
      okText: interfaceCopy('确认删除'),
      cancelText: interfaceCopy('取消'),
      okType: 'danger',
      onOk: async () => {
        const linkedModelIds = new Set(linkedModels.map((model) => model.id));
        try {
          await deleteSelfMaasProvider.mutateAsync(provider.id);
          if (apiDrawerModel && linkedModelIds.has(apiDrawerModel.id)) {
            setApiDrawerModel(null);
          }
          void message.success('个人供应商已删除');
        } catch (err) {
          void message.error((err as Error).message || '个人供应商删除失败');
          throw err;
        }
      }
    });
  }

  function confirmDeleteModel(model: MaasModel) {
    if (model.scope !== 'personal') {
      void message.warning('租户级模型不可由个人删除');
      return;
    }

    modal.confirm({
      title: interfaceCopy('删除个人模型'),
      content: `确认删除 ${model.displayName}？删除后模型目录中将不再展示该模型。`,
      okText: interfaceCopy('确认删除'),
      cancelText: interfaceCopy('取消'),
      okType: 'danger',
      onOk: async () => {
        try {
          await deleteSelfMaasModel.mutateAsync(model.id);
          if (apiDrawerModel?.id === model.id) {
            setApiDrawerModel(null);
          }
          void message.success('个人模型已删除');
        } catch (err) {
          void message.error((err as Error).message || '个人模型删除失败');
          throw err;
        }
      }
    });
  }

  const modelLoading = selfModels.isLoading && !selfModels.data;
  const providerQueryError = selfModels.error ?? selfMaasProviders.error;
  const modelQueryError = selfModels.error ?? selfMaasModels.error;
  const providerLoading = selfMaasProviders.isLoading && personalProviders.length === 0;
  const mineModelLoading = selfMaasModels.isLoading && personalModels.length === 0;
  const discoverModelLoading = selfModels.isLoading && tenantModels.length === 0;
  const mineModelFetching = selfMaasModels.isFetching && !mineModelLoading;
  const discoverModelFetching = selfModels.isFetching && !discoverModelLoading;

  const retryProviderQueries = () => {
    void selfModels.refetch();
    void selfMaasProviders.refetch();
  };

  const retryModelQueries = () => {
    void selfModels.refetch();
    void selfMaasModels.refetch();
  };

  if (modelLoading) {
    return <BrandLoading />;
  }

  if (view === 'detail') {
    const selectedId = new URLSearchParams(location.search).get('id');
    const model = allModels.find((item) => item.id === selectedId);
    const reference = model ? maasModelReference(model) : undefined;
    return (
      <ProPageContainer className="market-skill-detail-page" scrollable>
        <div className="market-skill-detail-shell">
          <QueryState
            layout="fill"
            emptyActions={<a href="/market/models">{interfaceCopy('返回模型目录')}</a>}
            data={model}
            isLoading={modelLoading || mineModelLoading}
            error={modelQueryError}
            isEmpty={(item) => !item}
            emptyDescription="没有找到该模型"
            onRetry={retryModelQueries}
          >
            {(item) => (
              <MarketDetailLayout
                name={item.displayName}
                enterpriseProvided={item.enterpriseProvided}
                icon={
                  <MaasBrandLogo
                    label={modelLogoLabel(item)}
                    candidates={modelLogoCandidates(item, reference)}
                    className="maas-detail-logo"
                  />
                }
                description={modelDescription(item, reference)}
                tags={modelCardPluginTags(item, reference)}
                status={item.status === 'enabled' ? '可调用' : '已停用'}
                onBack={() => navigate('/market/models', { replace: true })}
                backLabel="返回模型目录"
                facts={[
                  {
                    label: interfaceCopy('发布者'),
                    value: resolveModelAuthor(item, reference).label
                  },
                  ...(item.providerName && item.providerName !== item.providerId
                    ? [{ label: interfaceCopy('供应商'), value: item.providerName }]
                    : []),
                  {
                    label: interfaceCopy('来源'),
                    value: item.scope === 'personal' ? '个人接入' : '工作区授权'
                  },
                  {
                    label: interfaceCopy('上下文'),
                    value: formatContextLength(item.contextLength)
                  },
                  {
                    label: interfaceCopy('最大输出'),
                    value: item.maxOutputTokens
                      ? formatPreciseTokenWindow(item.maxOutputTokens)
                      : '未公布'
                  }
                ]}
                actions={
                  <Button type="text" href={modelDocumentationHref(item)}>
                    {interfaceCopy('模型文档')}
                  </Button>
                }
                tabs={{
                  items: [
                    {
                      key: 'overview',
                      label: interfaceCopy('介绍'),
                      children: (
                        <div className="market-skill-overview resource-markdown">
                          <h2>{interfaceCopy('使用方式')}</h2>
                          <p>
                            {interfaceCopy(
                              '在会话的模型选择器中选择此模型；通过 API 使用时，请使用下方模型标识。'
                            )}
                          </p>
                          <Text copyable={{ text: item.modelId }}>{item.modelId}</Text>
                          <h2>{interfaceCopy('能力')}</h2>
                          <p>
                            {modelCardPluginTags(item, reference).join('、') ||
                              interfaceCopy('未提供能力标签')}
                          </p>
                        </div>
                      )
                    },
                    {
                      key: 'pricing',
                      label: interfaceCopy('价格与限制'),
                      children: (
                        <div className="market-skill-overview resource-markdown">
                          <Descriptions
                            column={1}
                            items={[
                              {
                                key: 'input',
                                label: interfaceCopy('输入价格'),
                                children: formatModelTokenPrice(
                                  item.inputPriceCentsPer1k,
                                  item.currency
                                )
                              },
                              {
                                key: 'output',
                                label: interfaceCopy('输出价格'),
                                children: formatModelTokenPrice(
                                  item.outputPriceCentsPer1k,
                                  item.currency
                                )
                              },
                              {
                                key: 'rpm',
                                label: interfaceCopy('每分钟请求'),
                                children: item.rpmLimit ?? '未设置'
                              },
                              {
                                key: 'tpm',
                                label: interfaceCopy('每分钟 Token'),
                                children: item.tpmLimit ?? '未设置'
                              }
                            ]}
                          />
                        </div>
                      )
                    }
                  ]
                }}
              />
            )}
          </QueryState>
        </div>
      </ProPageContainer>
    );
  }

  const sharedOverlays = (
    <>
      <ProviderModal
        open={providerModalOpen}
        form={providerForm}
        editing={Boolean(editingProvider)}
        saving={createSelfMaasProvider.isPending || updateSelfMaasProvider.isPending}
        tenantProviders={tenantProviders}
        providerReferenceOptions={providerReferenceOptions}
        onCancel={() => {
          setEditingProvider(null);
          setProviderModalOpen(false);
        }}
        onFinish={handleCreateProvider}
      />
      <ModelModal
        open={modelModalOpen}
        form={modelForm}
        editing={Boolean(editingModel)}
        saving={createSelfMaasModel.isPending || updateSelfMaasModel.isPending}
        providers={allProviders}
        models={allModels}
        providerOptions={providerOptions}
        modelOptions={modelSourceOptions}
        modelSpecs={selfMaasModelSpecs.data ?? []}
        onCancel={() => {
          setEditingModel(null);
          setModelModalOpen(false);
        }}
        onFinish={handleCreateModel}
      />
      <Drawer
        title={
          <Space>
            <BookOpen size={16} />
            <span>MaaS API Docs</span>
            <Text type="secondary">{interfaceCopy('API 调试')}</Text>
          </Space>
        }
        open={Boolean(apiDrawerModel)}
        overlaySize="wide"
        closable={false}
        extra={
          <Button
            aria-label={interfaceCopy('关闭 API 调试')}
            icon={<X size={16} />}
            onClick={() => setApiDrawerModel(null)}
            type="text"
          />
        }
        onClose={() => setApiDrawerModel(null)}
      >
        <ApiDebugPanel model={apiDrawerModel} />
      </Drawer>
      <Drawer
        title={
          <Space>
            <Route size={16} />
            <span>{interfaceCopy('协议路由图')}</span>
            {routeGraphDrawerModel ? (
              <Text type="secondary">{routeGraphDrawerModel.displayName}</Text>
            ) : null}
          </Space>
        }
        open={Boolean(routeGraphDrawerModel)}
        overlaySize="wide"
        closable={false}
        destroyOnHidden
        afterOpenChange={(open) => setRouteGraphDrawerReady(open)}
        extra={
          <Button
            aria-label={interfaceCopy('关闭协议路由图')}
            icon={<X size={16} />}
            onClick={() => setRouteGraphDrawerModel(null)}
            type="text"
          />
        }
        onClose={() => setRouteGraphDrawerModel(null)}
      >
        {routeGraphDrawerModel && routeGraphDrawerReady ? (
          <MaasProtocolRouteGraphPanel model={routeGraphDrawerModel} />
        ) : null}
      </Drawer>
    </>
  );

  if (view === 'personal') {
    if (!signedIn) {
      return <GuestAccessEmpty description={t('auth.modelsAfterLogin')} />;
    }

    return (
      <>
        <Flex vertical gap={24} className="maas-page maas-personal-management">
          <section aria-label={interfaceCopy('个人供应商')}>
            <ProCard
              className="maas-resource-card"
              title={
                <span className="maas-card-title">
                  <Server size={16} />
                  {interfaceCopy('个人供应商')}
                </span>
              }
              extra={
                <Button
                  type="primary"
                  icon={<Plus size={14} />}
                  onClick={() => openProviderModal()}
                >
                  {interfaceCopy('新建个人供应商')}
                </Button>
              }
            >
              <Paragraph type="secondary">
                {interfaceCopy(
                  '可直接使用“供应商标识/上游模型名”调用，例如 zai/glm-5.3，无需新建个人模型。 “已启用”表示配置处于启用状态，不代表已验证上游连接或模型权限。'
                )}
              </Paragraph>
              {providerQueryError ? (
                renderRetryableQueryError(providerQueryError, retryProviderQueries)
              ) : (
                <QueryState
                  isLoading={providerLoading}
                  error={null}
                  data={personalProviders}
                  isEmpty={(data) => data.length === 0}
                  emptyDescription="暂无个人供应商"
                >
                  {(data) => (
                    <DataTable<MaasProvider>
                      rowKey="id"
                      columns={providerColumns}
                      dataSource={data}
                      pagination={false}
                      scroll={{ x: 'max-content' }}
                      sticky={false}
                    />
                  )}
                </QueryState>
              )}
            </ProCard>
          </section>

          <section aria-label={interfaceCopy('个人模型')}>
            <ProCard
              className="maas-resource-card"
              title={
                <span className="maas-card-title">
                  <Bot size={16} />
                  {interfaceCopy('个人模型')}
                </span>
              }
              extra={
                <Button type="primary" icon={<Plus size={14} />} onClick={() => openModelModal()}>
                  {interfaceCopy('新建模型')}
                </Button>
              }
            >
              {modelQueryError ? (
                renderRetryableQueryError(modelQueryError, retryModelQueries)
              ) : (
                <Spin spinning={mineModelFetching}>
                  <QueryState
                    isLoading={mineModelLoading}
                    error={null}
                    data={mineModels}
                    isEmpty={(data) => data.length === 0}
                    emptyDescription="暂无个人模型"
                  >
                    {(data) => (
                      <DataTable<MaasModel>
                        rowKey="id"
                        columns={modelColumns}
                        dataSource={data}
                        pagination={false}
                        scroll={{ x: 'max-content' }}
                        sticky={false}
                      />
                    )}
                  </QueryState>
                </Spin>
              )}
            </ProCard>
          </section>
        </Flex>
        {sharedOverlays}
      </>
    );
  }

  return (
    <ProPageContainer
      className={`maas-page${embedded ? ' maas-page-embedded' : ''}`}
      scrollable={!embedded}
    >
      <Flex vertical gap={24} className="maas-workspace">
        <section id="maas-catalog" className="maas-catalog-workspace">
          {!signedIn ? (
            <GuestAccessEmpty description={t('auth.modelsAfterLogin')} />
          ) : modelQueryError ? (
            renderRetryableQueryError(modelQueryError, retryModelQueries)
          ) : (
            <Flex vertical gap={24} className="maas-catalog-stack">
              <section className="maas-section" aria-label={interfaceCopy('可发现模型')}>
                <CatalogBrowseControls
                  searchLabel="搜索模型"
                  searchPlaceholder={interfaceCopy('搜索模型')}
                  searchValue={searchText}
                  onSearchChange={setSearchText}
                  filterLabel="模型作者"
                  options={authorFilterOptions.map((option) => ({
                    value: option.id,
                    label: option.label
                  }))}
                  value={activeAuthorFilter}
                  onFilterChange={setActiveAuthorFilter}
                  searchActions={
                    <CatalogViewControls
                      label={interfaceCopy('模型目录')}
                      sort={catalogSort}
                      sortOptions={[
                        { value: 'default', label: interfaceCopy('默认排序') },
                        { value: 'name', label: interfaceCopy('名称排序') },
                        { value: 'context', label: interfaceCopy('上下文长度') }
                      ]}
                      onSortChange={setCatalogSort}
                      layout={catalogLayout}
                      onLayoutChange={setCatalogLayout}
                    />
                  }
                />

                <div className="maas-catalog-results">
                  <Spin spinning={discoverModelFetching}>
                    <QueryState
                      layout="fill"
                      isLoading={discoverModelLoading}
                      error={null}
                      data={discoverModels}
                      isEmpty={(items) => items.length === 0}
                      emptyDescription={
                        deferredSearch.trim() || activeAuthorFilter !== 'all'
                          ? '没有找到匹配的模型'
                          : localCatalog
                            ? '本机暂无共享模型'
                            : '暂无共享模型'
                      }
                    >
                      {(data) => {
                        const visibleItems = data.slice(0, visibleModelCount);
                        const hasMore = visibleModelCount < data.length;
                        return (
                          <Flex vertical gap={16}>
                            <CatalogLayout layout={catalogLayout} surface="plain">
                              <div className="maas-model-grid" data-layout={catalogLayout}>
                                {visibleItems.map((model) => (
                                  <ModelCatalogCard
                                    key={model.id}
                                    model={model}
                                    models={allModels}
                                    onOpenDetails={() =>
                                      navigate(
                                        `/market/models/detail?id=${encodeURIComponent(model.id)}`
                                      )
                                    }
                                  />
                                ))}
                              </div>
                            </CatalogLayout>
                            {hasMore ? (
                              <div
                                key={`maas-load-more-${visibleModelCount}`}
                                ref={bindLoadMoreSentinel}
                                className="maas-load-more-sentinel"
                                aria-hidden="true"
                              />
                            ) : (
                              <p className="maas-load-more-end">{interfaceCopy('没有更多了')}</p>
                            )}
                          </Flex>
                        );
                      }}
                    </QueryState>
                  </Spin>
                </div>
              </section>
            </Flex>
          )}
        </section>
      </Flex>
      <FloatButton
        className="maas-back-top"
        icon={<ArrowUp size={18} strokeWidth={2.2} aria-hidden />}
        tooltip={interfaceCopy('回到顶部')}
        aria-label={interfaceCopy('回到顶部')}
        onClick={() => {
          const page = document.querySelector(
            '.maas-page.app-page-container-scrollable, .market-page.app-page-container-scrollable'
          ) as HTMLElement | null;
          if (page) {
            page.scrollTo({ top: 0, behavior: 'smooth' });
            return;
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
      {sharedOverlays}
    </ProPageContainer>
  );
}

function MaasProtocolRouteGraphPanel({ model }: { model: MaasModel }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  // Prefer catalog UUID so path params never include gateway model ids with '/'.
  const graphQuery = useSelfProtocolRouteGraph(
    model.modelCatalogId || (model.scope === 'personal' ? model.id : model.modelId) || model.id
  );
  return (
    <QueryState
      isLoading={graphQuery.isLoading}
      error={graphQuery.error}
      data={graphQuery.data}
      onRetry={() => void graphQuery.refetch()}
      errorMessage="协议路由图加载失败"
      emptyDescription="暂无协议路由图"
      isEmpty={(graph) => !graph?.edges?.length}
    >
      {(graph) => (
        <ProtocolRouteGraphView
          mode="readonly"
          graph={graph}
          providerName={model.providerName}
          providerBaseUrl={model.providerBaseUrl}
        />
      )}
    </QueryState>
  );
}

function ProviderModal({
  open,
  form,
  editing,
  saving,
  tenantProviders,
  providerReferenceOptions,
  onCancel,
  onFinish
}: {
  open: boolean;
  form: FormInstance<ProviderFormValues>;
  editing: boolean;
  saving: boolean;
  tenantProviders: MaasProvider[];
  providerReferenceOptions: Array<{ value: string; label: ReactNode; searchText: string }>;
  onCancel: () => void;
  onFinish: (values: ProviderFormValues) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  function applyProviderReference(referenceId?: string) {
    const reference = MODEL_REFERENCE_PROVIDERS.find((provider) => provider.id === referenceId);
    form.setFieldValue('referenceProviderId', referenceId);
    if (!reference) return;
    form.setFieldsValue({
      providerKey: normalizedProviderKey(reference.id),
      name: reference.name,
      baseUrl: reference.baseUrls[0] ?? '',
      rpmLimit: form.getFieldValue('rpmLimit') ?? 0,
      tpmLimit: form.getFieldValue('tpmLimit') ?? 0
    });
  }

  return (
    <Modal
      title={editing ? interfaceCopy('编辑个人供应商') : interfaceCopy('新建个人供应商')}
      open={open}
      overlaySize="wide"
      className="maas-form-modal"
      okText={editing ? interfaceCopy('保存') : interfaceCopy('创建')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={saving}
      onCancel={onCancel}
      onOk={() => void form.submit()}
      destroyOnHidden
    >
      <Form<ProviderFormValues> form={form} layout="vertical" onFinish={onFinish}>
        <ProviderConfigFields
          editing={editing}
          requireApiKey={!editing}
          limitsOptional
          providerKeyPlaceholder="例如 my-deepseek"
          namePlaceholder="例如 我的 DeepSeek 代理"
          baseUrlPlaceholder="https://example.com/v1"
          apiKeyPlaceholder={editing ? '留空不变更密钥' : 'sk-...'}
          apiKeyExtra={
            editing
              ? '留空表示不更换已保存的供应商密钥。'
              : '该 Key 会加密保存到后端，只用于网关转发。'
          }
          prefixFields={
            <>
              <Form.Item
                name="referenceProviderId"
                label={interfaceCopy('常见供应商模板')}
                extra={interfaceCopy(
                  '选择后会填充供应商名称、标准 Base URL 和初始协议，密钥与限流仍按个人接入情况配置。'
                )}
              >
                <Select
                  allowClear
                  disabled={editing}
                  showSearch={{ optionFilterProp: 'searchText' }}
                  placeholder={interfaceCopy('OpenAI / 百炼 / DeepSeek / 智谱')}
                  options={providerReferenceOptions}
                  onChange={applyProviderReference}
                />
              </Form.Item>
              <Form.Item name="sourceProviderId" label={interfaceCopy('基于租户供应商')}>
                <Select
                  allowClear
                  disabled={editing}
                  placeholder={interfaceCopy('可选，选择后继承连接与限流参考')}
                  options={tenantProviders.map((provider) => ({
                    value: provider.id,
                    label: <ProviderSelectLabel provider={provider} />
                  }))}
                  onChange={(providerId) => {
                    const provider = tenantProviders.find((item) => item.id === providerId);
                    if (!provider) return;
                    form.setFieldsValue({
                      referenceProviderId:
                        provider.referenceProviderId ?? maasProviderReference(provider)?.id,
                      providerKey: provider.providerKey,
                      baseUrl: provider.baseUrl,
                      ...(typeof provider.rpmLimit === 'number'
                        ? { rpmLimit: provider.rpmLimit }
                        : {}),
                      ...(typeof provider.tpmLimit === 'number'
                        ? { tpmLimit: provider.tpmLimit }
                        : {})
                    });
                  }}
                />
              </Form.Item>
            </>
          }
        />
      </Form>
    </Modal>
  );
}

function ModelModal({
  open,
  form,
  editing,
  saving,
  providers,
  models,
  providerOptions,
  modelOptions,
  modelSpecs,
  onCancel,
  onFinish
}: {
  open: boolean;
  form: FormInstance<ModelFormValues>;
  editing: boolean;
  saving: boolean;
  providers: MaasProvider[];
  models: MaasModel[];
  providerOptions: Array<{ value: string; label: ReactNode; searchLabel: string }>;
  modelOptions: Array<{ value: string; label: ReactNode; searchLabel: string }>;
  modelSpecs: ModelSpecView[];
  onCancel: () => void;
  onFinish: (values: ModelFormValues) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();
  const [checkingModel, setCheckingModel] = useState(false);

  function applySourceModel(sourceModelId?: string) {
    const source = models.find((model) => model.id === sourceModelId);
    form.setFieldValue('sourceModelId', sourceModelId);
    if (!source) return;

    const reference = maasModelReference(source);
    const selectedModelSpec = modelSpecs.find(
      (spec) => spec.id === form.getFieldValue('modelSpecId')
    );
    const sourceModelSpec = modelSpecs.find((spec) => spec.id === source.modelSpecId);
    const modelSpec = selectedModelSpec ?? sourceModelSpec;
    form.setFieldsValue({
      inferencePricing: source.inferencePricing ?? {},
      webSearchEnabled: source.webSearchEnabled ?? true,
      publicModelId: source.publicModelId ?? reference?.defaultModelId,
      modelSpecId: modelSpec?.id,
      upstreamModelName: source.upstreamModelName ?? source.displayName,
      baseModelName: modelSpec?.baseModelName,
      name: { zh: modelSpec?.baseModelName ?? '' },
      upstreamModelId: `my-${(source.upstreamModelId ?? source.modelId)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}`,
      providerId: source.providerId,
      modelVendor: modelSpec ? modelSpec.publisher || modelSpec.vendor : undefined,
      modelSource: modelSpec?.modelSource,
      modelTypes: modelSpec?.modelTypes ?? [],
      capabilities: modelSpec?.modelFeatures ?? [],
      contextLength: modelSpec ? formatTokenWindow(modelSpec.contextWindow) : undefined,
      ...catalogPriceFormValues({
        priceCurrency: source.currency,
        inputPriceCentsPer1k: source.inputPriceCentsPer1k,
        outputPriceCentsPer1k: source.outputPriceCentsPer1k,
        implicitCacheHitPriceCentsPer1k: source.cachePriceCentsPer1k,
        explicitCacheReadPriceCentsPer1k: source.cachePriceCentsPer1k,
        explicitCacheCreate5mPriceCentsPer1k: source.inputPriceCentsPer1k,
        explicitCacheCreate1hPriceCentsPer1k: source.inputPriceCentsPer1k,
        inputPricePer1k: source.inputPricePer1k,
        outputPricePer1k: source.outputPricePer1k,
        implicitCacheHitPricePer1k: source.implicitCacheHitPricePer1k,
        explicitCacheReadPricePer1k: source.explicitCacheReadPricePer1k,
        cacheCreationPricePer1k: source.cacheCreationPricePer1k,
        reasoningOutputPricePer1k: source.reasoningOutputPricePer1k,
        imageOutputPricePer1k: source.imageOutputPricePer1k,
        priceTiers: source.priceTiers
      })
    });
  }

  async function checkModelIdentifier() {
    try {
      await form.validateFields(['providerId', 'upstreamModelId']);
      setCheckingModel(true);
      const providerId = form.getFieldValue('providerId');
      const upstreamModelId = form.getFieldValue('upstreamModelId')?.trim();
      const provider = providers.find((item) => item.id === providerId);
      const duplicate = models.some(
        (model) => model.providerId === providerId && model.upstreamModelId === upstreamModelId
      );
      if (duplicate) {
        void message.warning(
          '当前供应商下已有同名模型，仍可保存为个人配置，请确认调用 ID 是否应复用'
        );
        return;
      }

      const selectedPublicModelId = form.getFieldValue('publicModelId');
      const reference =
        findModelReferenceByPublicId(selectedPublicModelId) ??
        findModelReference({
          modelId: upstreamModelId,
          upstreamModelId,
          providerName: provider?.name
        });
      const identifiers = reference
        ? new Set(
            [reference.defaultModelId, ...modelReferencePublicIdentifiers(reference)].map((item) =>
              item.toLowerCase()
            )
          )
        : undefined;
      if (upstreamModelId && identifiers?.has(upstreamModelId.toLowerCase())) {
        void message.success(`模型 ID 已匹配 ${reference?.displayName} 公开参考`);
        return;
      }
      void message.warning('未匹配到公开参考，仍可保存，请确认供应商支持该调用 ID');
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'errorFields' in err) return;
      void message.error((err as Error).message || '模型 ID 校验失败');
    } finally {
      setCheckingModel(false);
    }
  }

  return (
    <Modal
      title={editing ? interfaceCopy('编辑个人模型') : interfaceCopy('新建个人模型')}
      open={open}
      overlaySize="wide"
      className="maas-form-modal"
      okText={editing ? interfaceCopy('保存') : interfaceCopy('创建')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={saving}
      onCancel={onCancel}
      onOk={() => void form.submit()}
      destroyOnHidden
    >
      <ModelCatalogForm<ModelFormValues>
        form={form}
        priceMode="tiers"
        providerOptions={providerOptions}
        modelSpecs={modelSpecs}
        sections={['asset', 'channel', 'pricing']}
        onFinish={onFinish}
        providerPlaceholder="选择已授权或个人供应商"
        configSubtitle="选择供应商，并填写该渠道实际接受的模型 ID 与名称。"
        upstreamModelIdLabel="上游/调用模型 ID"
        upstreamModelIdPlaceholder="GLM-5.2 / qwen-plus-latest"
        checkingModel={checkingModel}
        onCheckModel={() => void checkModelIdentifier()}
        onModelSpecChange={() => undefined}
        extraConfigFields={
          <Form.Item name="sourceModelId" label={interfaceCopy('基于租户/已有模型')}>
            <Select
              allowClear
              showSearch={{ optionFilterProp: 'searchLabel' }}
              options={modelOptions}
              placeholder={interfaceCopy('可选，选择后复制字段作为个人模型')}
              onChange={applySourceModel}
            />
          </Form.Item>
        }
      />
    </Modal>
  );
}

function ModelCatalogCard({
  model,
  models,
  onOpenDetails
}: {
  model: MaasModel;
  models: readonly MaasModel[];
  onOpenDetails: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const reference = maasModelReference(model);
  const display = modelhubDisplayMeta(model, models);
  const author = resolveModelAuthor(model, reference);
  const context = formatContextLength(model.contextLength);
  const inputPrice = formatModelTokenPrice(model.inputPriceCentsPer1k, model.currency);
  const outputPrice = formatModelTokenPrice(model.outputPriceCentsPer1k, model.currency);
  return (
    <CatalogItem
      className="maas-model-card"
      iconTone="transparent"
      stackedMeta
      item={{
        title: display.name,
        enterpriseProvided: model.enterpriseProvided,
        description: modelDescription(model, reference) || '暂无描述',
        icon: (
          <>
            <MaasBrandLogo
              label={modelLogoLabel(model)}
              candidates={modelLogoCandidates(model, reference)}
              className="maas-catalog-logo"
            />
          </>
        ),
        source: author.label,
        tags: [
          model.nativeProtocols?.includes('dashscope.asr.realtime')
            ? model.enterpriseProvided
              ? '企业授权'
              : '个人资源'
            : model.scope === 'personal'
              ? '我的'
              : '租户授权',
          ...modelCardPluginTags(model, reference)
        ],
        status: model.status === 'enabled' ? '可调用' : '已停用',
        meta: model.nativeProtocols?.includes('dashscope.asr.realtime')
          ? '实时转写 · 16 kHz · 按音频时长计量'
          : `${context} 上下文 · 输入 ${inputPrice} · 输出 ${outputPrice}`
      }}
      onOpen={onOpenDetails}
    />
  );
}

function resolveMaasDebugProtocols(edges: readonly ProtocolRouteEdge[]): ModelProtocol[] {
  const natives = probeProtocolsFromRouteEdges([...edges]);
  if (natives.length > 0) return natives;
  // Models served only through translated lanes (for example ark.chat
  // upstreams) have no native edge; callers address them through the
  // OpenAI-compatible ingress skin, which the gateway translates upstream.
  const hasTranslatedLane = edges.some(
    (edge) =>
      edge.strategy !== 'reject' &&
      normalizeProtocolRouteProtocol(edge.ingressProtocol) === 'openai.chat'
  );
  return hasTranslatedLane ? ['openai.chat'] : [];
}

function ApiDebugPanel({ model }: { model: MaasModel | null }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const graphQuery = useSelfProtocolRouteGraph(
    model?.modelCatalogId ||
      (model?.scope === 'personal' ? model?.id : model?.modelId) ||
      model?.id ||
      'none'
  );
  const debugProtocols = resolveMaasDebugProtocols(graphQuery.data?.edges ?? []);
  const [protocol, setProtocol] = useState<ModelProtocol | undefined>(() => debugProtocols[0]);
  const [debugResult, setDebugResult] = useState('');
  const { message } = App.useApp();
  const [gatewayMode, setGatewayMode] = useState<ApiGatewayMode>('self-session');
  const [language, setLanguage] = useState<ApiLanguage>('curl');
  const tokenRef = `$${gatewayTokenEnvName(gatewayMode)}`;
  const supportedProtocolKey = debugProtocols.join('|');
  const protocolOptions = MODEL_PROTOCOL_OPTIONS.filter((option) =>
    debugProtocols.includes(option.value)
  );
  const realtimeSpeech =
    model?.nativeProtocols?.includes('dashscope.asr.realtime') ||
    debugProtocols.includes('dashscope.asr.realtime');
  const example =
    model && protocol && !realtimeSpeech
      ? apiRequestExample(model, gatewayMode, protocol)
      : undefined;
  const snippet = example ? apiSnippet(example, gatewayMode, language) : '';
  const nativeProtocol = debugProtocols[0];
  const gatewayName = gatewayModeLabel(gatewayMode);

  useEffect(() => {
    setDebugResult('');
  }, [gatewayMode, language, model?.id, protocol]);

  useEffect(() => {
    setProtocol(debugProtocols[0]);
  }, [model?.id, supportedProtocolKey]);

  if (!model) {
    return <Empty description={interfaceCopy('请选择模型')} />;
  }
  if (realtimeSpeech)
    return (
      <Alert
        type="info"
        showIcon
        title={interfaceCopy('实时语音识别')}
        description={interfaceCopy(
          '在会话的麦克风菜单中进入会议模式，选择此转写模型并开始录音。实时音频通过 WebSocket 传输，由服务端校验资源授权；此处不提供 HTTP 文件转写示例。'
        )}
      />
    );
  if (graphQuery.isLoading) {
    return <Spin />;
  }
  if (!protocol || !example) {
    return (
      <Alert
        type="error"
        showIcon
        title={interfaceCopy('模型协议配置无效')}
        description={interfaceCopy(
          '协议路由图上尚无可用原生边。请先在管理端开通同协议原生边，网关不会猜测、降级或切换协议。'
        )}
      />
    );
  }

  async function copyExample(text: string, successText: string) {
    const copied = await copyText(text);
    if (copied) {
      setDebugResult(successText);
      void message.success('已复制');
      return;
    }
    setDebugResult('复制失败，请手动选中内容复制。');
    void message.error('复制失败，请手动复制');
  }

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        title={`${modelhubDisplayName(model)} · ${example.title}`}
        description={interfaceCopy(
          '网关按所选协议原样转发，不执行协议转换、降级、切换或二次调用。默认使用模型原生协议。'
        )}
      />

      <Form layout="vertical">
        <Space wrap align="start" size="middle">
          <Form.Item
            label={interfaceCopy('调用协议')}
            style={{ flex: '1 1 30%', minWidth: 0, marginBottom: 0 }}
          >
            <Select<ModelProtocol>
              aria-label={interfaceCopy('调用协议')}
              value={protocol}
              onChange={setProtocol}
              options={protocolOptions}
            />
          </Form.Item>
          <Form.Item
            label={interfaceCopy('调用入口')}
            style={{ flex: '1 1 30%', minWidth: 0, marginBottom: 0 }}
          >
            <Select<ApiGatewayMode>
              aria-label={interfaceCopy('调用入口')}
              value={gatewayMode}
              onChange={setGatewayMode}
              options={[
                { label: interfaceCopy('当前会话'), value: 'self-session' },
                { label: interfaceCopy('API 凭证'), value: 'api-credential' }
              ]}
            />
          </Form.Item>
          <Form.Item
            label={interfaceCopy('示例语言')}
            style={{ flex: '1 1 30%', minWidth: 0, marginBottom: 0 }}
          >
            <Select<ApiLanguage>
              aria-label={interfaceCopy('示例语言')}
              value={language}
              onChange={setLanguage}
              options={[
                { label: 'curl', value: 'curl' },
                { label: 'Python', value: 'python' },
                { label: 'Go', value: 'go' },
                { label: 'Node.js', value: 'node' }
              ]}
            />
          </Form.Item>
        </Space>
      </Form>

      <Descriptions title={interfaceCopy('调用信息')} bordered size="small" column={1}>
        <Descriptions.Item label={interfaceCopy('模型')}>{model.modelId}</Descriptions.Item>
        <Descriptions.Item label={interfaceCopy('协议')}>
          <Space wrap>
            <Tag color="blue">{example.title}</Tag>
            {protocol === nativeProtocol && <Tag color="green">{interfaceCopy('原生协议')}</Tag>}
          </Space>
        </Descriptions.Item>
        <Descriptions.Item label={interfaceCopy('入口')}>{gatewayName}</Descriptions.Item>
        <Descriptions.Item label={interfaceCopy('鉴权')}>
          {gatewayAuthDescription(gatewayMode)}
          <br />
          <Text code>Authorization: Bearer {tokenRef}</Text>
        </Descriptions.Item>
        <Descriptions.Item label={interfaceCopy('模型列表')}>{example.modelsUrl}</Descriptions.Item>
        <Descriptions.Item label={interfaceCopy('请求地址')}>
          <Space wrap>
            <Text code>{example.url}</Text>
            <Button
              type="text"
              size="small"
              icon={<Copy size={14} />}
              onClick={() => void copyExample(example.url, 'HTTP 请求地址已复制。')}
            >
              {interfaceCopy('复制地址')}
            </Button>
          </Space>
        </Descriptions.Item>
        <Descriptions.Item label={interfaceCopy('响应')}>
          {example.responseDescription}
        </Descriptions.Item>
      </Descriptions>

      <Card
        size="small"
        title={interfaceCopy('{{v0}} 示例', { v0: languageLabel(language) })}
        extra={
          <Button
            type="text"
            size="small"
            icon={<Copy size={14} />}
            onClick={() =>
              void copyExample(
                snippet,
                `${languageLabel(language)} 示例代码已复制，可替换真实令牌后运行。`
              )
            }
          >
            {interfaceCopy('复制代码')}
          </Button>
        }
      >
        <Paragraph type="secondary">
          {interfaceCopy(
            '请求体使用当前协议的原生字段；平台只映射模型调用 ID、注入渠道凭证并记录旁路用量。'
          )}
        </Paragraph>
        <pre style={{ margin: 0, overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
          <code>{snippet}</code>
        </pre>
      </Card>

      {debugResult && <Alert type="success" showIcon title={debugResult} />}
    </Space>
  );
}
function MaasBrandLogo({
  label,
  candidates = [],
  className
}: {
  label: string;
  candidates?: string[];
  className: string;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <BrandLogoAvatar
      logo={resolveModelProviderLogo(label, ...candidates)}
      label={label}
      className={className}
      imgClassName="maas-provider-logo-img"
      fallbackClassName="maas-provider-logo-fallback"
    />
  );
}

function ProviderSelectLabel({ provider }: { provider: MaasProvider }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span className="maas-provider-select-label">
      <MaasBrandLogo
        label={provider.name}
        candidates={[provider.baseUrl]}
        className="maas-provider-logo maas-provider-logo-select"
      />
      <span>{provider.name}</span>
      <small>{scopeLabel(provider.scope)}</small>
    </span>
  );
}

function ProviderReferenceOption({ provider }: { provider: ModelProviderReference }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span className="maas-provider-select-label maas-reference-option">
      <MaasBrandLogo
        label={provider.name}
        candidates={[provider.baseUrls[0]]}
        className="maas-provider-logo maas-provider-logo-select"
      />
      <span>{provider.name}</span>
      <small>{provider.baseUrls[0]}</small>
    </span>
  );
}

function ModelSelectLabel({
  model,
  models = [],
  showModelId = false
}: {
  model: MaasModel;
  models?: readonly MaasModel[];
  showModelId?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const reference = maasModelReference(model);
  const modelDisplay = modelhubDisplayMeta(model, models);
  const metaText = [
    modelBrandLabel(model, reference),
    modelDisplay.providerLabel,
    showModelId ? model.modelId : scopeLabel(model.scope)
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className="maas-model-select-label">
      <MaasBrandLogo
        label={modelLogoLabel(model)}
        candidates={modelLogoCandidates(model, reference)}
        className="maas-provider-logo maas-provider-logo-select"
      />
      <span>{modelDisplay.name}</span>
      <small>{metaText}</small>
    </span>
  );
}

function ScopeTag({ scope }: { scope: MaasScope }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return <Tag color={scope === 'tenant' ? 'blue' : 'purple'}>{scopeLabel(scope)}</Tag>;
}

function scopeLabel(scope: MaasScope) {
  return scope === 'tenant' ? '租户级' : '自建';
}

function languageLabel(language: ApiLanguage) {
  const labels: Record<ApiLanguage, string> = {
    curl: 'curl',
    python: 'Python',
    go: 'Go',
    node: 'NodeJS'
  };
  return labels[language];
}

function gatewayModeLabel(mode: ApiGatewayMode) {
  return mode === 'self-session' ? '当前会话网关' : 'API 凭证网关';
}

function gatewayAuthDescription(mode: ApiGatewayMode) {
  if (mode === 'self-session') {
    return '应用和 BaseAgent 使用当前登录会话鉴权。复制示例到本地调试时，可用平台 session token 填充 TL_SESSION_TOKEN。';
  }
  return 'Claude Code、Codex 等外部客户端使用 API Key 或 OAuth token；智能体运行时使用平台签发的专用凭证。';
}

function gatewayTokenEnvName(mode: ApiGatewayMode) {
  return mode === 'self-session' ? 'TL_SESSION_TOKEN' : 'TLAIC_GATEWAY_TOKEN';
}

function gatewayBaseUrl(mode: ApiGatewayMode) {
  const suffix = mode === 'self-session' ? '/api/self/v1/gateway' : '/api/gateway/v1';
  return `${resolveApiOrigin()}${suffix}`;
}

function resolveApiOrigin() {
  const configured = getApiBaseUrl();
  if (configured) return configured;
  if (typeof window !== 'undefined') return window.location.origin;
  return 'https://maas.tlaic.local';
}

function providerStatusTag(status: ProviderStatus) {
  const color = status === 'enabled' ? 'green' : status === 'warning' ? 'orange' : 'default';
  const label = status === 'enabled' ? '已启用' : status === 'warning' ? '需检查' : '已停用';
  return <Tag color={color}>{label}</Tag>;
}

function renderRateLimit(rpmLimit?: number | null, tpmLimit?: number | null, multiline = false) {
  if (typeof rpmLimit !== 'number' || typeof tpmLimit !== 'number') {
    return <Text>—</Text>;
  }

  const rpm = rpmLimit.toLocaleString(interfaceLocale());
  const tpm = tpmLimit.toLocaleString(interfaceLocale());
  return multiline ? (
    <Text>
      RPM {rpm}
      <br />
      TPM {tpm}
    </Text>
  ) : (
    <Text>
      RPM {rpm} / TPM {tpm}
    </Text>
  );
}

function renderRetryableQueryError(error: ApiError, onRetry: () => void) {
  return (
    <Alert
      type="error"
      showIcon
      title={interfaceCopy('加载失败，请重试')}
      description={error.message}
      action={
        <Button size="small" onClick={onRetry}>
          {interfaceCopy('重试')}
        </Button>
      }
    />
  );
}

function createTenantProviders(models: AuthorizedModel[]): MaasProvider[] {
  const map = new Map<string, MaasProvider>();
  for (const model of models) {
    const existing = map.get(model.providerId);
    if (existing) continue;
    const referenceProvider = findModelProviderReference({
      id: model.providerId,
      name: model.providerName,
      baseUrl: model.baseUrl
    });
    map.set(model.providerId, {
      id: model.providerId,
      providerKey:
        model.providerKey ||
        normalizedProviderKey(model.providerName || model.providerId) ||
        'provider',
      name: model.providerName || model.providerId,
      baseUrl: model.baseUrl || '租户控制台托管',
      status: 'enabled',
      scope: 'tenant',
      enterpriseProvided: models.some(
        (item) => item.providerId === model.providerId && item.enterpriseProvided
      ),
      referenceProviderId: referenceProvider?.id
    });
  }
  return [...map.values()];
}

function mapAuthorizedModel(model: AuthorizedModel): MaasModel {
  const reference = findModelReference({
    modelId: model.modelId,
    upstreamModelId: model.upstreamModelId,
    displayName: model.displayName,
    providerName: model.providerName,
    providerBaseUrl: model.baseUrl
  });
  return {
    id: `tenant:${model.providerId}:${model.modelId}`,
    modelCatalogId: model.modelCatalogId,
    modelId: model.modelId,
    upstreamModelId: model.upstreamModelId,
    upstreamModelName: model.upstreamModelName || model.displayName,
    baseModelName: model.baseModelName || model.displayName,
    displayName: modelhubDisplayName(model),
    enterpriseProvided: model.enterpriseProvided,
    modelVendor: model.modelVendor,
    providerId: model.providerId,
    providerName: model.providerName || model.providerId,
    providerBaseUrl: model.baseUrl,
    scope: 'tenant',
    publicModelId: reference?.defaultModelId,
    modelSpecId: model.modelSpecId ?? reference?.id,
    nativeProtocols: model.nativeProtocols,
    protocolCapabilities: model.protocolCapabilities,
    inferencePricing: model.inferencePricing,
    webSearchEnabled: model.webSearchEnabled,
    modelTypes: model.modelTypes ?? [],
    capabilities: model.modelFeatures ?? [],
    contextLength: model.contextLength,
    maxOutputTokens: model.maxOutputTokens ?? parseTokenWindow(reference?.maxOutputTokens) ?? null,
    modelSource: reference?.modelSource ?? 'unknown',
    currency: model.priceCurrency,
    inputPriceCentsPer1k: model.inputPriceCentsPer1k,
    outputPriceCentsPer1k: model.outputPriceCentsPer1k,
    cachePriceCentsPer1k: model.cachePriceCentsPer1k,
    inputPricePer1k: model.inputPricePer1k,
    outputPricePer1k: model.outputPricePer1k,
    implicitCacheHitPricePer1k: model.implicitCacheHitPricePer1k,
    explicitCacheReadPricePer1k: model.explicitCacheReadPricePer1k,
    cacheCreationPricePer1k: model.cacheCreationPricePer1k,
    reasoningOutputPricePer1k: model.reasoningOutputPricePer1k,
    imageOutputPricePer1k: model.imageOutputPricePer1k,
    priceTiers: model.priceTiers,
    status: 'enabled'
  };
}

function mapSelfMaasProvider(provider: SelfMaasProviderView): MaasProvider {
  return {
    id: provider.id,
    providerKey: provider.providerKey || normalizedProviderKey(provider.name || provider.id),
    name: provider.name,
    baseUrl: provider.baseUrl,
    status: provider.status === 'active' ? 'enabled' : 'disabled',
    scope: 'personal',
    rpmLimit: provider.rpmLimit,
    tpmLimit: provider.tpmLimit
  };
}

function mapSelfMaasModel(model: SelfMaasCatalogView): MaasModel {
  return {
    id: model.id,
    modelCatalogId: model.id,
    modelId: model.modelId,
    upstreamModelId: model.upstreamModelId,
    upstreamModelName: model.upstreamModelName || model.displayName,
    baseModelName: model.baseModelName || model.displayName,
    displayName: model.displayName,
    modelVendor: model.modelVendor,
    providerId: model.providerId,
    providerName: model.providerName,
    providerBaseUrl: model.providerBaseUrl,
    scope: 'personal',
    publicModelId: model.modelId,
    modelSpecId: model.modelSpecId,
    modelTypes: model.modelTypes ?? [],
    capabilities: model.modelFeatures ?? [],
    protocolCapabilities: model.protocolCapabilities,
    inferencePricing: model.inferencePricing,
    webSearchEnabled: model.webSearchEnabled,
    contextLength: model.contextLength,
    maxOutputTokens: model.maxOutputTokens,
    modelSource: model.modelSource,
    currency: model.priceCurrency,
    inputPriceCentsPer1k: model.inputPriceCentsPer1k,
    outputPriceCentsPer1k: model.outputPriceCentsPer1k,
    cachePriceCentsPer1k: model.cachePriceCentsPer1k,
    inputPricePer1k: model.inputPricePer1k,
    outputPricePer1k: model.outputPricePer1k,
    implicitCacheHitPricePer1k: model.implicitCacheHitPricePer1k,
    explicitCacheReadPricePer1k: model.explicitCacheReadPricePer1k,
    cacheCreationPricePer1k: model.cacheCreationPricePer1k,
    reasoningOutputPricePer1k: model.reasoningOutputPricePer1k,
    imageOutputPricePer1k: model.imageOutputPricePer1k,
    priceTiers: model.priceTiers,
    status: model.status
  };
}

function resolvePersonalProviderNames(models: MaasModel[], providers: MaasProvider[]) {
  return models.map((model) => {
    // Authorized models carry the source's name. Legacy connected catalogs may
    // reuse a connection ID across providers; only personal records need resolution.
    if (model.scope !== 'personal') return model;
    const provider = providers.find(
      (item) => item.scope === 'personal' && item.id === model.providerId
    );
    return provider
      ? {
          ...model,
          providerName: provider.name,
          rpmLimit: provider.rpmLimit,
          tpmLimit: provider.tpmLimit
        }
      : model;
  });
}

function normalizedProviderKey(value: string) {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64);
}

function maasProviderReference(provider?: MaasProvider) {
  if (!provider) return undefined;
  return findModelProviderReference({
    id: provider.referenceProviderId ?? provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl
  });
}

function maasModelReference(model: MaasModel) {
  return (
    findModelReferenceByPublicId(model.publicModelId) ??
    findModelReference({
      modelId: model.modelId,
      displayName: model.displayName,
      providerName: model.providerName,
      providerBaseUrl: model.providerBaseUrl
    })
  );
}

function modelVendorFromReference(reference: ModelReference) {
  return inferModelVendor([
    reference.displayName,
    reference.defaultModelId,
    reference.publisher,
    reference.providerId,
    ...reference.aliases,
    ...reference.modelIds
  ]);
}

function inferModelVendor(values: Array<string | undefined>) {
  const text = values.filter(Boolean).join(' ').toLowerCase();
  if (text.includes('glm')) return 'GLM';
  if (text.includes('doubao')) return 'Doubao';
  if (text.includes('deepseek')) return 'DeepSeek';
  if (text.includes('qwen')) return 'Qwen';
  if (text.includes('kimi')) return 'Kimi';
  if (text.includes('minimax')) return 'MiniMax';
  if (text.includes('mimo')) return 'Mimo';
  if (text.includes('gpt')) return 'GPT';
  if (text.includes('gemini')) return 'Gemini';
  if (text.includes('claude')) return 'Claude';
  return undefined;
}

function modelLogoLabel(model: MaasModel) {
  return modelhubDisplayName(model);
}

const MODEL_MODALITY_LABELS: Record<ModelReferenceModality, string> = {
  text: '文本',
  image: '图像',
  audio: '音频',
  video: '视频'
};

function modelCardPluginTags(model: MaasModel, reference?: ModelReference): string[] {
  if (model.nativeProtocols?.includes('dashscope.asr.realtime')) return ['音频', '实时语音识别'];
  const tags: string[] = [];
  for (const modality of modelCardModalities(model, reference)) {
    tags.push(MODEL_MODALITY_LABELS[modality]);
  }
  for (const type of model.modelTypes) {
    const value = type.trim();
    if (value && !tags.includes(value)) tags.push(value);
  }
  for (const plugin of model.capabilities) {
    const value = plugin.trim();
    if (value && !tags.includes(value)) tags.push(value);
  }
  return tags.slice(0, 3);
}

function modelCardModalities(
  model: MaasModel,
  reference?: ModelReference
): ModelReferenceModality[] {
  if (reference?.modalities?.length) {
    return Array.from(new Set(reference.modalities)).slice(0, 4);
  }

  const text = [...model.modelTypes, ...model.capabilities].join(' ').toLowerCase();
  const modalities: ModelReferenceModality[] = [];
  if (/(vision|image|图片|多模态|vl)/.test(text)) modalities.push('image');
  if (/(audio|speech|语音)/.test(text)) modalities.push('audio');
  if (/(video|视频)/.test(text)) modalities.push('video');
  if (modalities.length === 0 || /(text|chat|对话|coding|code)/.test(text)) {
    modalities.unshift('text');
  }
  return Array.from(new Set(modalities)).slice(0, 4);
}

function modelBrandLabel(model: MaasModel, reference?: ModelReference) {
  return firstMeaningfulModelLabel(
    model.modelVendor,
    reference?.publisher,
    inferModelVendor([
      model.displayName,
      model.modelId,
      model.publicModelId,
      reference?.displayName,
      reference?.defaultModelId
    ])
  );
}

function resolveModelAuthor(
  model: MaasModel,
  reference = maasModelReference(model)
): { id: ModelAuthorFilterId | 'other'; label: string } {
  const rawLabel =
    modelBrandLabel(model, reference) ||
    firstMeaningfulModelLabel(model.modelVendor, reference?.publisher) ||
    '';
  const haystack = [
    rawLabel,
    model.modelVendor,
    model.modelId,
    model.publicModelId,
    model.displayName,
    reference?.publisher,
    reference?.displayName,
    reference?.defaultModelId
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  for (const author of FEATURED_MODEL_AUTHORS) {
    if (author.match.some((token) => haystack.includes(token.toLowerCase()))) {
      return { id: author.id, label: author.label };
    }
  }

  return { id: 'other', label: rawLabel || interfaceCopy('其他') };
}

function firstMeaningfulModelLabel(...values: Array<string | undefined>) {
  return values.find((value) => {
    const text = value?.trim();
    if (!text) return false;
    const normalized = text.toLowerCase();
    return normalized !== '-' && normalized !== 'unknown' && normalized !== '未知';
  });
}

function modelLogoCandidates(model: MaasModel, reference?: ModelReference) {
  const referenceProvider = reference ? getModelReferenceProvider(reference) : undefined;
  return [
    ...(reference ? modelReferencePublicIdentifiers(reference) : []),
    model.modelVendor,
    model.publicModelId,
    model.modelId,
    model.sourceModelId,
    model.displayName,
    reference?.displayName,
    reference?.publisher,
    reference?.providerId,
    referenceProvider?.name,
    referenceProvider?.id,
    referenceProvider?.company,
    model.providerId,
    model.providerName,
    model.providerBaseUrl
  ].filter((value): value is string => Boolean(value));
}

function modelDescription(model: MaasModel, reference?: ModelReference) {
  if (model.nativeProtocols?.includes('dashscope.asr.realtime'))
    return '将连续语音实时转为文字，可用于会议录音。';
  if (reference) return reference.description;
  if (model.scope === 'tenant') {
    return '由租户管理员授权，可直接用于 MaaS 调用。';
  }
  return '自建模型，仅当前账号可见，可用于已授权智能体的模型接入。';
}

function formatContextLength(value: string | number) {
  return formatTokenWindow(value);
}

function formatPreciseTokenWindow(value: number) {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString(interfaceLocale(), { maximumFractionDigits: 1 })}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toLocaleString(interfaceLocale(), { maximumFractionDigits: 1 })}K`;
  }
  return value.toLocaleString(interfaceLocale());
}

function apiRequestExample(
  model: MaasModel,
  gatewayMode: ApiGatewayMode,
  protocol: ModelProtocol
): ApiRequestExample {
  const standardBaseUrl = gatewayBaseUrl(gatewayMode);
  const modelsUrl = `${standardBaseUrl}/models`;
  const supportsTools = model.capabilities.some((plugin) =>
    ['tools', 'function calling', 'tool calling'].includes(plugin.trim().toLowerCase())
  );
  const supportsReasoning = model.capabilities.some((plugin) =>
    ['reasoning', '推理'].includes(plugin.trim().toLowerCase())
  );
  const openAITool = {
    type: 'function',
    function: {
      name: 'lookup_project',
      description: '查询项目状态',
      parameters: {
        type: 'object',
        properties: { project_id: { type: 'string', description: '项目 ID' } },
        required: ['project_id']
      }
    }
  };

  switch (protocol) {
    case 'openai.chat': {
      const body: Record<string, unknown> = {
        model: model.modelId,
        messages: [{ role: 'user', content: '请总结项目状态并给出下一步建议' }],
        stream: false
      };
      if (supportsTools) {
        body.tools = [openAITool];
        body.tool_choice = 'auto';
      }
      if (supportsReasoning) body.reasoning_effort = 'medium';
      return {
        title: 'OpenAI Chat Completions',
        url: `${standardBaseUrl}/chat/completions`,
        modelsUrl,
        body,
        responseDescription: '返回原生 Chat Completions JSON；流式请求返回上游原始 SSE。'
      };
    }
    case 'openai.responses': {
      const body: Record<string, unknown> = {
        model: model.modelId,
        input: '请总结项目状态并给出下一步建议',
        stream: false
      };
      if (supportsTools) {
        body.tools = [
          {
            type: 'function',
            name: 'lookup_project',
            description: '查询项目状态',
            parameters: openAITool.function.parameters
          }
        ];
        body.tool_choice = 'auto';
      }
      if (supportsReasoning) body.reasoning = { effort: 'medium' };
      return {
        title: 'OpenAI Responses',
        url: `${standardBaseUrl}/responses`,
        modelsUrl,
        body,
        responseDescription: '返回原生 Responses JSON；流式请求返回上游原始事件序列。'
      };
    }
    case 'openai.embeddings':
      return {
        title: 'OpenAI Embeddings',
        url: `${standardBaseUrl}/embeddings`,
        modelsUrl,
        body: {
          model: model.modelId,
          input: ['需要向量化的第一段文本', '需要向量化的第二段文本']
        },
        responseDescription: '返回原生 Embeddings 向量与上游用量字段。'
      };
    case 'anthropic.messages': {
      const anthropicBaseUrl =
        gatewayMode === 'self-session'
          ? `${standardBaseUrl}/anthropic`
          : `${resolveApiOrigin()}/api/gateway/anthropic/v1`;
      const body: Record<string, unknown> = {
        model: model.modelId,
        max_tokens: 2048,
        messages: [{ role: 'user', content: '请总结项目状态并给出下一步建议' }],
        stream: false
      };
      if (supportsTools) {
        body.tools = [
          {
            name: 'lookup_project',
            description: '查询项目状态',
            input_schema: openAITool.function.parameters
          }
        ];
      }
      if (supportsReasoning) {
        body.thinking = { type: 'enabled', budget_tokens: 1024 };
      }
      return {
        title: 'Anthropic Messages',
        url: `${anthropicBaseUrl}/messages`,
        modelsUrl,
        body,
        responseDescription: '返回原生 Anthropic Message JSON；流式请求保留 event/data 帧。'
      };
    }
    case 'gemini.generate_content': {
      const generationConfig: Record<string, unknown> = { maxOutputTokens: 2048 };
      if (supportsReasoning) {
        generationConfig.thinkingConfig = { thinkingBudget: 1024 };
      }
      const body: Record<string, unknown> = {
        contents: [
          {
            role: 'user',
            parts: [{ text: '请总结项目状态并给出下一步建议' }]
          }
        ],
        generationConfig
      };
      if (supportsTools) {
        body.tools = [
          {
            functionDeclarations: [
              {
                name: 'lookup_project',
                description: '查询项目状态',
                parameters: openAITool.function.parameters
              }
            ]
          }
        ];
      }
      return {
        title: 'Gemini GenerateContent',
        url: `${standardBaseUrl}/models/${encodeURIComponent(model.modelId)}:generateContent`,
        modelsUrl,
        body,
        responseDescription: '返回原生 Gemini GenerateContent JSON；模型 ID 由 URL 路径传入。'
      };
    }
    default: {
      return mediaRequestExample(protocol, model.modelId, standardBaseUrl);
    }
    case 'ark.chat': {
      // ark.chat is an upstream-only lane executed by the gateway's Eino
      // exporter; callers address these models through the OpenAI-compatible
      // ingress skin, so the debug example reuses that request shape.
      return apiRequestExample(model, gatewayMode, 'openai.chat');
    }
  }
}

function apiSnippet(
  example: ApiRequestExample,
  gatewayMode: ApiGatewayMode,
  language: ApiLanguage
) {
  return buildApiSnippet(example, gatewayTokenEnvName(gatewayMode), language);
}
