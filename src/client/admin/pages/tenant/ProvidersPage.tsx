import {
  Alert,
  App,
  Button,
  Divider,
  Drawer,
  Form,
  Input,
  Space,
  Tabs,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import {
  CheckCard,
  DrawerForm,
  ProCard,
  ProDescriptions,
  ProList
} from '@ant-design/pro-components';
import {
  ChevronDown,
  ChevronUp,
  KeyRound,
  Layers,
  Link2,
  Gauge,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { tenantRoute, useAdminRouteQuery } from '../../routing';
import {
  MEDIA_INFERENCE_INTERFACES,
  formatFullDateTime,
  formatTokenWindow,
  latestProviderProtocolCheckEvidence,
  providerProtocolVerificationState,
  type ProviderProtocolVerificationState
} from '@tlaic/shared/domain';
import {
  providersApi,
  ApiError,
  apiProblemCode,
  DiscoverProviderModelsResponse,
  DiscoveredProviderModel,
  ModelProtocol,
  ProviderProtocolCheckEvidence,
  ProviderProtocolCheckFailureKind,
  ProviderView,
  UpdateProviderRequest
} from '@tlaic/shared/api';
import { BrandLogoAvatar, resolveModelProviderLogo } from '@tlaic/shared/branding';
import {
  useCatalog,
  useCheckProviderModels,
  useCheckProviderProtocol,
  useCreateProvider,
  useDeleteProvider,
  useProviderProtocolChecks,
  useProviders,
  useUpdateProvider
} from '@tlaic/shared/hooks';
import {
  MODEL_PROTOCOL_OPTIONS,
  ProviderConfigFields,
  QueryState,
  StatusTag,
  buildProviderMutation,
  isHttpOrHttpsUrl,
  useHighImpactConfirm,
  useResponsiveDrawerWidth,
  type ProviderFormValues
} from '@tlaic/shared/ui';
import { ProPageContainer } from '@tlaic/shared/ui';
import { filterDiscoveredModels, sortDiscoveredModels } from './modelDiscoverySelection';

export type { ProviderFormValues };
export { buildProviderMutation, isHttpOrHttpsUrl };

const { Text } = Typography;

const PROTOCOL_DETAILS: Record<ModelProtocol, { label: string; endpoint: string; note: string }> = {
  ...(Object.fromEntries(
    MEDIA_INFERENCE_INTERFACES.map(({ protocol, label, path }) => [
      protocol,
      {
        label,
        endpoint: path,
        note: '相对 BaseURL；仅声明连接接口，实际调用还需配置模型能力、原生路由和计价。'
      }
    ])
  ) as Record<
    (typeof MEDIA_INFERENCE_INTERFACES)[number]['protocol'],
    { label: string; endpoint: string; note: string }
  >),
  'openai.chat': {
    label: 'OpenAI Chat Completions',
    endpoint: '/chat/completions',
    note: '相对 BaseURL；版本号（如 /v1）应写在连接地址中'
  },
  'openai.embeddings': {
    label: 'OpenAI Embeddings',
    endpoint: '/embeddings',
    note: '相对 BaseURL；版本号（如 /v1）应写在连接地址中'
  },
  'openai.responses': {
    label: 'OpenAI Responses',
    endpoint: '/responses',
    note: '相对 BaseURL；版本号（如 /v1）应写在连接地址中'
  },
  'anthropic.messages': {
    label: 'Anthropic Messages',
    endpoint: '/messages',
    note: '相对 BaseURL；版本号（如 /v1）应写在连接地址中'
  },
  'gemini.generate_content': {
    label: 'Gemini GenerateContent',
    endpoint: '/models/{route}:generateContent',
    note: '相对 BaseURL；版本号（如 /v1beta）应写在连接地址中，路由占位符只用于确认接口'
  },
  'ark.chat': {
    label: 'Ark Chat Completions',
    endpoint: '/chat/completions',
    note: '相对 BaseURL；Ark 连接地址需包含版本路径（如 /api/v3），由网关 Eino 出口车道翻译执行'
  }
};

const FAILURE_LABELS: Record<ProviderProtocolCheckFailureKind, string> = {
  '': '',
  invalid_target: '目标地址无效',
  transport_error: '网络连接失败',
  authentication_failed: '接口存在，但凭据未通过',
  endpoint_not_found: '未发现接口',
  rate_limited: '接口存在，但被限流',
  request_rejected: '请求被拒绝',
  upstream_error: '接口存在，但上游异常'
};

type ProviderEditorState =
  | { open: false; mode: 'create' }
  | { open: true; mode: 'create' }
  | { open: true; mode: 'edit'; providerId: string };

type AutomaticProtocolCheckPhase = ProviderProtocolCheckEvidence['status'] | 'checking' | 'error';

interface AutomaticProtocolCheckState {
  phase: AutomaticProtocolCheckPhase;
  message?: string;
}

type ProviderModelsLoadStatus = 'idle' | 'waiting' | 'loading' | 'ready' | 'error';

interface ProviderModelsState {
  status: ProviderModelsLoadStatus;
  models: DiscoveredProviderModel[];
  total: number;
  error?: string;
}

const PROVIDER_MODELS_PREVIEW = 8;

function providerProtocolKey(providerId: string, protocol: ModelProtocol) {
  return `${providerId}:${protocol}`;
}

export type ProtocolCheckState = ProviderProtocolVerificationState;

export function latestProtocolCheck(
  evidence: ProviderProtocolCheckEvidence[],
  protocol: ModelProtocol
): ProviderProtocolCheckEvidence | undefined {
  return latestProviderProtocolCheckEvidence(evidence, protocol);
}

export function protocolCheckState(
  provider: ProviderView,
  evidence?: ProviderProtocolCheckEvidence
): ProtocolCheckState {
  return providerProtocolVerificationState(provider, evidence);
}

export function protocolsNeedingAutomaticCheck(
  provider: Pick<ProviderView, 'status' | 'updatedAt'>,
  evidence: readonly ProviderProtocolCheckEvidence[],
  protocols: readonly ModelProtocol[],
  now = Date.now(),
  freshnessMs = 60_000
): ModelProtocol[] {
  if (provider.status !== 'active') return [];
  return [...new Set(protocols)].filter((protocol) => {
    const latest = latestProviderProtocolCheckEvidence(evidence, protocol);
    if (!latest || providerProtocolVerificationState(provider, latest) === 'stale') return true;
    const checkedAt = Date.parse(latest.createdAt);
    return !Number.isFinite(checkedAt) || now - checkedAt >= freshnessMs;
  });
}

export async function verifyDeclaredProviderProtocols<T>(
  providerId: string,
  protocols: readonly ModelProtocol[],
  verify: (providerId: string, protocol: ModelProtocol) => Promise<T>
): Promise<PromiseSettledResult<T>[]> {
  const uniqueProtocols = [...new Set(protocols)];
  const outcomes: PromiseSettledResult<T>[] = [];
  for (const protocol of uniqueProtocols) {
    try {
      outcomes.push({ status: 'fulfilled', value: await verify(providerId, protocol) });
    } catch (reason) {
      outcomes.push({ status: 'rejected', reason });
    }
  }
  return outcomes;
}

export function providerModelDraftSearchParams(
  providerId: string,
  model: Pick<DiscoveredProviderModel, 'id' | 'displayName' | 'contextLength'>
) {
  const upstreamModelId = model.id.trim();
  const upstreamModelName = model.displayName?.trim() || upstreamModelId;
  const params = new URLSearchParams({
    provider: providerId.trim(),
    create: 'provider-model',
    upstreamModelId,
    upstreamModelName
  });
  if (
    model.contextLength != null &&
    Number.isSafeInteger(model.contextLength) &&
    model.contextLength >= 0
  ) {
    params.set('contextLength', String(model.contextLength));
  }
  return params;
}

type ProviderDrawerTab = 'config' | 'protocols';

export default function ProvidersPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { tid: tenantId } = useAdminRouteQuery();
  const highImpact = useHighImpactConfirm();
  const [editor, setEditor] = useState<ProviderEditorState>({ open: false, mode: 'create' });
  const [drawerTab, setDrawerTab] = useState<ProviderDrawerTab>('config');
  const [protocolProviderId, setProtocolProviderId] = useState<string>();
  const [modelProviderId, setModelProviderId] = useState<string>();
  const [checkingProtocol, setCheckingProtocol] = useState<ModelProtocol>();
  const [checkingModelInspection, setCheckingModelInspection] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [protocolEvidenceByProvider, setProtocolEvidenceByProvider] = useState<
    Record<string, ProviderProtocolCheckEvidence[]>
  >({});
  const [automaticProtocolChecks, setAutomaticProtocolChecks] = useState<
    Record<string, AutomaticProtocolCheckState>
  >({});
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ProviderModelsState>>({});
  const [expandedModelsByProvider, setExpandedModelsByProvider] = useState<Record<string, boolean>>(
    {}
  );
  const automaticProtocolRunRef = useRef(0);
  const [form] = Form.useForm<ProviderFormValues>();

  const providersQuery = useProviders();
  const catalogQuery = useCatalog();
  const createProvider = useCreateProvider();
  const updateProvider = useUpdateProvider();
  const deleteProvider = useDeleteProvider();
  const protocolChecks = useProviderProtocolChecks(protocolProviderId);
  const checkProtocol = useCheckProviderProtocol();
  const checkModels = useCheckProviderModels();

  const providers = providersQuery.data ?? [];
  const providerRows = providers;
  const catalog = catalogQuery.data ?? [];
  const editingProvider =
    editor.open && editor.mode === 'edit'
      ? (providers.find((provider) => provider.id === editor.providerId) ??
        providerRows.find((provider) => provider.id === editor.providerId))
      : undefined;
  const protocolProvider =
    providers.find((provider) => provider.id === protocolProviderId) ??
    providerRows.find((provider) => provider.id === protocolProviderId);
  const modelProvider =
    providers.find((provider) => provider.id === modelProviderId) ??
    providerRows.find((provider) => provider.id === modelProviderId);
  const modelCountsByProvider = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of catalog) {
      counts.set(model.providerId, (counts.get(model.providerId) ?? 0) + 1);
    }
    return counts;
  }, [catalog]);
  const configuredModelIDs = useMemo(
    () =>
      new Set(
        catalog
          .filter((model) => model.providerId === modelProviderId)
          .map((model) => model.upstreamModelId)
      ),
    [catalog, modelProviderId]
  );
  useEffect(() => {
    const runId = automaticProtocolRunRef.current + 1;
    automaticProtocolRunRef.current = runId;
    if (providerRows.length === 0) {
      setAutomaticProtocolChecks({});
      setModelsByProvider({});
      return;
    }

    const initialChecks: Record<string, AutomaticProtocolCheckState> = {};
    const initialModels: Record<string, ProviderModelsState> = {};
    for (const provider of providerRows) {
      if (provider.status === 'active') {
        initialModels[provider.id] = { status: 'waiting', models: [], total: 0 };
      } else {
        initialModels[provider.id] = { status: 'idle', models: [], total: 0 };
      }
    }
    setAutomaticProtocolChecks(initialChecks);
    setModelsByProvider(initialModels);

    const updateEvidence = (providerId: string, evidence: ProviderProtocolCheckEvidence[]) => {
      if (automaticProtocolRunRef.current !== runId) return;
      setProtocolEvidenceByProvider((current) => ({ ...current, [providerId]: evidence }));
    };

    const updateModels = (providerId: string, state: ProviderModelsState) => {
      if (automaticProtocolRunRef.current !== runId) return;
      setModelsByProvider((current) => ({ ...current, [providerId]: state }));
    };

    const refreshProviderProtocols = async (provider: ProviderView) => {
      try {
        const evidence = (await providersApi.listProtocolChecks(provider.id)).data ?? [];
        updateEvidence(provider.id, evidence);
      } catch {
        // A fresh endpoint check can still recover the visible state below.
      }
    };

    const loadProviderModels = async (provider: ProviderView) => {
      updateModels(provider.id, { status: 'loading', models: [], total: 0 });
      try {
        const result = await providersApi.checkModels(provider.id);
        if (automaticProtocolRunRef.current !== runId) return;
        const models = result.data ?? result.models ?? [];
        const total = result.pagination?.total ?? result.pagination?.modelsFetched ?? models.length;
        updateModels(provider.id, { status: 'ready', models, total });
      } catch (error) {
        updateModels(provider.id, {
          status: 'error',
          models: [],
          total: 0,
          error: errorMessage(error, '读取模型失败')
        });
      }
    };

    const runSequentialChecks = async () => {
      for (const provider of providerRows) {
        if (automaticProtocolRunRef.current !== runId) return;
        if (provider.status !== 'active') continue;
        await refreshProviderProtocols(provider);
        if (automaticProtocolRunRef.current !== runId) return;
        await loadProviderModels(provider);
      }
    };

    void runSequentialChecks();
    return () => {
      if (automaticProtocolRunRef.current === runId) automaticProtocolRunRef.current += 1;
    };
  }, [providerRows, providersQuery.dataUpdatedAt]);

  const closeEditor = () => {
    setEditor({ open: false, mode: 'create' });
    setDrawerTab('config');
    setProtocolProviderId(undefined);
    setCheckingProtocol(undefined);
    form.resetFields();
  };

  const openCreate = () => {
    form.resetFields();
    form.setFieldsValue({
      providerKey: '',
      name: '',
      baseUrl: '',
      apiKey: '',
      rpmLimit: 0,
      tpmLimit: 0
    });
    setDrawerTab('config');
    setProtocolProviderId(undefined);
    setEditor({ open: true, mode: 'create' });
  };

  const openEdit = (provider: ProviderView, tab: ProviderDrawerTab = 'config') => {
    form.resetFields();
    form.setFieldsValue({
      providerKey: provider.providerKey,
      name: provider.name,
      baseUrl: provider.baseUrl,
      apiKey: '',
      rpmLimit: provider.rpmLimit,
      tpmLimit: provider.tpmLimit,
      status: provider.status
    });
    setDrawerTab(tab);
    setProtocolProviderId(provider.id);
    setEditor({ open: true, mode: 'edit', providerId: provider.id });
  };

  const saveProvider = async (values: ProviderFormValues) => {
    try {
      const payload = buildProviderMutation(values);
      if (editor.mode === 'create') {
        await createProvider.mutateAsync({
          providerKey: payload.providerKey,
          name: payload.name,
          baseUrl: payload.baseUrl,
          apiKey: payload.apiKey,
          rpmLimit: payload.rpmLimit,
          tpmLimit: payload.tpmLimit
        });
        message.success('已创建');
      } else if (editor.open && editor.mode === 'edit') {
        const body: UpdateProviderRequest = {
          name: payload.name,
          baseUrl: payload.baseUrl,
          rpmLimit: payload.rpmLimit,
          tpmLimit: payload.tpmLimit,
          status: payload.status
        };
        if (payload.apiKey) body.apiKey = payload.apiKey;
        await updateProvider.mutateAsync({ id: editor.providerId, body });
        message.success('已保存');
      }
      closeEditor();
      return true;
    } catch (error) {
      if (isFormValidationError(error)) return false;
      message.error(errorMessage(error, '保存供应商失败'));
      return false;
    }
  };

  const confirmRemoveProvider = (provider: ProviderView) => {
    const linkedModels = modelCountsByProvider.get(provider.id) ?? 0;
    const deleteUnavailable = catalogQuery.isLoading || Boolean(catalogQuery.error);
    if (deleteUnavailable) {
      message.warning('正在确认关联模型，请稍后');
      return;
    }
    if (linkedModels > 0) {
      message.warning(`仍关联 ${linkedModels} 个模型，请先解除模型绑定`);
      return;
    }
    highImpact.confirm(
      {
        title: `删除供应商 ${provider.name}?`,
        okText: '确认删除',
        subject: provider.name,
        impact: '供应商连接配置和协议检测历史将被删除。',
        recoverability: '该操作不可恢复；已有关联模型时后端会拒绝删除。',
        auditNote: '本次操作将写入租户审计记录。',
        tone: 'danger'
      },
      async () => {
        try {
          await deleteProvider.mutateAsync(provider.id);
          message.success('已删除');
          if (editor.open && editor.mode === 'edit' && editor.providerId === provider.id) {
            closeEditor();
          }
        } catch (error) {
          message.error(errorMessage(error, '删除供应商失败'));
        }
      }
    );
  };

  const runProtocolCheck = async (protocol: ModelProtocol) => {
    if (!protocolProvider) return;
    try {
      setCheckingProtocol(protocol);
      const result = await checkProtocol.mutateAsync({
        providerId: protocolProvider.id,
        protocol
      });
      const refreshed = await protocolChecks.refetch();
      if (refreshed.data) {
        setProtocolEvidenceByProvider((current) => ({
          ...current,
          [protocolProvider.id]: refreshed.data ?? []
        }));
      }
      setAutomaticProtocolChecks((current) => {
        const next = { ...current };
        delete next[providerProtocolKey(protocolProvider.id, protocol)];
        return next;
      });
      if (result.endpointExists) {
        message.success('接口存在');
      } else {
        message.warning('未确认接口');
      }
    } catch (error) {
      message.error(errorMessage(error, '协议接口检测失败'));
    } finally {
      setCheckingProtocol(undefined);
    }
  };

  const runModelCheck = async (providerOverride?: ProviderView) => {
    const provider = providerOverride ?? modelProvider;
    if (!provider) return;
    try {
      setCheckingModelInspection(true);
      const result = await checkModels.mutateAsync(provider.id);
      const count = result.data?.length ?? result.models?.length ?? 0;
      message.success(count > 0 ? `已读取 ${count} 个模型` : '未返回模型');
    } catch (error) {
      message.error(errorMessage(error, '读取模型失败'));
    } finally {
      setCheckingModelInspection(false);
    }
  };

  const manageModels = (provider: ProviderView) => {
    navigate(tenantRoute(tenantId, 'models', { provider: provider.id }));
  };

  const addDiscoveredModel = (provider: ProviderView, model: DiscoveredProviderModel) => {
    navigate(
      tenantRoute(
        tenantId,
        'models',
        Object.fromEntries(providerModelDraftSearchParams(provider.id, model).entries())
      )
    );
  };

  const viewConfiguredModel = (provider: ProviderView, model: DiscoveredProviderModel) => {
    const params = new URLSearchParams({
      provider: provider.id,
      q: model.id
    });
    navigate(tenantRoute(tenantId, 'models', Object.fromEntries(params.entries())));
  };

  const drawerOpen = editor.open;
  const isEditMode = editor.open && editor.mode === 'edit';

  const providerConfigFields = (
    <ProviderConfigFields
      editing={isEditMode}
      showStatus={isEditMode}
      requireApiKey={editor.mode === 'create'}
      limitsOptional
      apiKeyPlaceholder={isEditMode ? editingProvider?.apiKeyPreview || '留空保持不变' : 'sk-...'}
    />
  );

  return (
    <ProPageContainer surface="admin" className="tenant-endpoints-page">
      {highImpact.node}

      <div className="provider-page-toolbar">
        <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
          新增供应商
        </Button>
      </div>

      <QueryState
        isLoading={providersQuery.isLoading}
        error={providersQuery.error}
        data={providerRows}
        isEmpty={(data) => data.length === 0}
        onRetry={() => void providersQuery.refetch()}
        emptyDescription="暂无供应商"
      >
        {(data) => (
          <ProList<ProviderView>
            className="provider-pro-list"
            rowKey="id"
            ghost
            grid={{ gutter: 16, column: 1 }}
            dataSource={data}
            pagination={false}
            cardProps={{
              styles: { body: { padding: 0 } },
              variant: 'borderless',
              className: 'provider-pro-list-card'
            }}
            metas={{
              content: {
                render: (_, provider) => (
                  <ProviderCard
                    provider={provider}
                    linkedModels={modelCountsByProvider.get(provider.id) ?? 0}
                    evidence={protocolEvidenceByProvider[provider.id] ?? []}
                    automaticChecks={automaticProtocolChecks}
                    modelsState={
                      modelsByProvider[provider.id] ?? {
                        status: 'idle',
                        models: [],
                        total: 0
                      }
                    }
                    modelsExpanded={Boolean(expandedModelsByProvider[provider.id])}
                    configuredModelIDs={
                      new Set(
                        catalog
                          .filter((model) => model.providerId === provider.id)
                          .map((model) => model.upstreamModelId)
                      )
                    }
                    onToggleModels={() =>
                      setExpandedModelsByProvider((current) => ({
                        ...current,
                        [provider.id]: !current[provider.id]
                      }))
                    }
                    onEdit={() => openEdit(provider, 'config')}
                    onProtocols={() => openEdit(provider, 'protocols')}
                    onManageModels={() => manageModels(provider)}
                    onAddModel={(model) => addDiscoveredModel(provider, model)}
                    onViewModel={(model) => viewConfiguredModel(provider, model)}
                    onDelete={() => confirmRemoveProvider(provider)}
                    deleteDisabledReason={
                      catalogQuery.isLoading || Boolean(catalogQuery.error)
                        ? '正在确认关联模型，请稍后'
                        : (modelCountsByProvider.get(provider.id) ?? 0) > 0
                          ? `仍关联 ${modelCountsByProvider.get(provider.id)} 个模型，请先解除模型绑定`
                          : undefined
                    }
                  />
                )
              }
            }}
          />
        )}
      </QueryState>

      <DrawerForm<ProviderFormValues>
        className="provider-drawer-form"
        title={editor.mode === 'create' ? '新增供应商' : '供应商详情'}
        open={drawerOpen}
        form={form}
        layout="vertical"
        autoFocusFirstInput
        drawerProps={{
          width: 'min(640px, 100vw)',
          destroyOnHidden: true,
          className: 'provider-editor-drawer'
        }}
        submitter={
          drawerTab === 'protocols'
            ? false
            : {
                searchConfig: { submitText: '保存', resetText: '取消' },
                submitButtonProps: {
                  loading: createProvider.isPending || updateProvider.isPending
                }
              }
        }
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
        onFinish={saveProvider}
      >
        {isEditMode && editingProvider ? (
          <>
            <ProDescriptions
              className="provider-drawer-summary"
              column={2}
              size="small"
              columns={[
                {
                  title: '标识',
                  render: () => editingProvider.providerKey
                },
                {
                  title: '凭据',
                  render: () => credentialStatusLabel(editingProvider.credentialStatus)
                },
                {
                  title: '关联模型',
                  span: 2,
                  render: () => (
                    <Button type="link" size="small" onClick={() => manageModels(editingProvider)}>
                      {(modelCountsByProvider.get(editingProvider.id) ?? 0).toLocaleString('zh-CN')}{' '}
                      个
                    </Button>
                  )
                },
                {
                  title: '连接地址',
                  span: 2,
                  render: () => (
                    <Tooltip title={editingProvider.baseUrl}>
                      <Text code ellipsis style={{ maxWidth: '100%' }}>
                        {editingProvider.baseUrl}
                      </Text>
                    </Tooltip>
                  )
                }
              ]}
              title={
                <Space size={10}>
                  <BrandLogoAvatar
                    logo={resolveModelProviderLogo(editingProvider.name, editingProvider.baseUrl)}
                    label={editingProvider.name}
                    className="admin-brand-logo"
                    imgClassName="admin-brand-logo-img"
                    fallbackClassName="admin-brand-logo-fallback"
                  />
                  <span>{editingProvider.name}</span>
                  <StatusTag value={editingProvider.status} />
                </Space>
              }
            />

            <Tabs
              className="provider-drawer-tabs"
              activeKey={drawerTab}
              onChange={(key) => setDrawerTab(key as ProviderDrawerTab)}
              items={[
                { key: 'config', label: '配置', children: providerConfigFields },
                {
                  key: 'protocols',
                  label: '协议检测',
                  children: (
                    <ProtocolCheckPanel
                      provider={editingProvider}
                      evidence={
                        protocolChecks.data ?? protocolEvidenceByProvider[editingProvider.id] ?? []
                      }
                      loading={protocolChecks.isLoading}
                      error={protocolChecks.error}
                      checkingProtocol={checkingProtocol}
                      onRetry={() => void protocolChecks.refetch()}
                      onCheck={runProtocolCheck}
                    />
                  )
                }
              ]}
            />
          </>
        ) : (
          providerConfigFields
        )}
      </DrawerForm>

      <ModelListCheckModal
        provider={modelProvider}
        result={checkModels.data}
        loading={checkingModelInspection}
        error={checkModels.error}
        search={modelSearch}
        configuredModelIDs={configuredModelIDs}
        onCheck={runModelCheck}
        onSearchChange={setModelSearch}
        onAddModel={addDiscoveredModel}
        onViewModel={viewConfiguredModel}
        onClose={() => {
          setModelProviderId(undefined);
          setCheckingModelInspection(false);
          setModelSearch('');
          checkModels.reset();
        }}
      />
    </ProPageContainer>
  );
}

function ProviderCard({
  provider,
  linkedModels,
  evidence,
  automaticChecks,
  modelsState,
  modelsExpanded,
  configuredModelIDs,
  deleteDisabledReason,
  onToggleModels,
  onEdit,
  onProtocols,
  onManageModels,
  onAddModel,
  onViewModel,
  onDelete
}: {
  provider: ProviderView;
  linkedModels: number;
  evidence: ProviderProtocolCheckEvidence[];
  automaticChecks: Record<string, AutomaticProtocolCheckState>;
  modelsState: ProviderModelsState;
  modelsExpanded: boolean;
  configuredModelIDs: ReadonlySet<string>;
  deleteDisabledReason?: string;
  onToggleModels: () => void;
  onEdit: () => void;
  onProtocols: () => void;
  onManageModels: () => void;
  onAddModel: (model: DiscoveredProviderModel) => void;
  onViewModel: (model: DiscoveredProviderModel) => void;
  onDelete: () => void;
}) {
  const [modelSearch, setModelSearch] = useState('');
  const protocolChips = [...new Set(evidence.map((item) => item.protocol))].map((protocol) => {
    const automatic = automaticChecks[providerProtocolKey(provider.id, protocol)];
    const latest = latestProviderProtocolCheckEvidence(evidence, protocol);
    const phase = automatic?.phase ?? providerProtocolVerificationState(provider, latest);
    return {
      protocol,
      label: PROTOCOL_DETAILS[protocol]?.label ?? protocol,
      ...protocolPhaseDisplay(phase, automatic?.message, latest)
    };
  });
  const health = aggregateProtocolHealth(protocolChips.map((item) => item.phase));
  const credentialTone =
    provider.credentialStatus === 'ok'
      ? 'success'
      : provider.credentialStatus === 'missing'
        ? 'warning'
        : 'danger';
  const totalModels = modelsState.total || modelsState.models.length;
  const sortedModels = sortDiscoveredModels(modelsState.models);
  const filteredModels = filterDiscoveredModels(sortedModels, modelSearch);
  const filtering = modelSearch.trim().length > 0;
  const previewModels = filteredModels.slice(0, PROVIDER_MODELS_PREVIEW);
  const visibleModels = modelsExpanded || filtering ? filteredModels : previewModels;
  const modelsReady = modelsState.status === 'ready';
  const canExpand = modelsReady && !filtering && filteredModels.length > PROVIDER_MODELS_PREVIEW;

  return (
    <ProCard className="provider-card" variant="outlined" hoverable>
      <header className="provider-card-header">
        <button type="button" className="provider-card-identity" onClick={onEdit}>
          <BrandLogoAvatar
            logo={resolveModelProviderLogo(provider.name, provider.baseUrl)}
            label={provider.name}
            className="admin-brand-logo provider-card-logo"
            imgClassName="admin-brand-logo-img"
            fallbackClassName="admin-brand-logo-fallback"
          />
          <div className="provider-card-titles">
            <div className="provider-card-title-line">
              <strong>{provider.name}</strong>
              <StatusTag value={provider.status} />
              <Tag color={health.color} variant="filled">
                协议{health.label}
              </Tag>
            </div>
            <span>
              {provider.providerKey}
              <Text type="secondary"> · 更新于 {formatFullDateTime(provider.updatedAt)}</Text>
            </span>
          </div>
        </button>
        <Space wrap className="provider-card-header-actions">
          <Button icon={<Layers size={14} />} onClick={onManageModels}>
            管理模型
          </Button>
          <Button type="primary" icon={<Pencil size={14} />} onClick={onEdit}>
            编辑
          </Button>
          <Tooltip title={deleteDisabledReason}>
            <Button
              danger
              icon={<Trash2 size={14} />}
              disabled={Boolean(deleteDisabledReason)}
              onClick={onDelete}
            >
              删除
            </Button>
          </Tooltip>
        </Space>
      </header>

      <div className="provider-card-metrics">
        <section className="provider-metric">
          <div className="provider-metric-label">
            <Link2 size={14} />
            <span>连接地址</span>
          </div>
          <Tooltip title={provider.baseUrl}>
            <code className="provider-metric-url">{provider.baseUrl}</code>
          </Tooltip>
        </section>
        <section className={`provider-metric provider-metric-${credentialTone}`}>
          <div className="provider-metric-label">
            <KeyRound size={14} />
            <span>凭据</span>
          </div>
          <strong>{credentialStatusLabel(provider.credentialStatus)}</strong>
          {provider.apiKeyPreview ? <small>{provider.apiKeyPreview}</small> : null}
        </section>
        <section className="provider-metric">
          <div className="provider-metric-label">
            <Gauge size={14} />
            <span>限流</span>
          </div>
          <strong>RPM {rateLabel(provider.rpmLimit)}</strong>
          <small>TPM {rateLabel(provider.tpmLimit)}</small>
        </section>
        <section className="provider-metric">
          <div className="provider-metric-label">
            <Layers size={14} />
            <span>已配置</span>
          </div>
          <strong>{linkedModels.toLocaleString('zh-CN')}</strong>
        </section>
      </div>

      <Divider className="provider-card-divider" />

      <section className="provider-card-protocols">
        <div className="provider-card-protocols-head">
          <strong>协议</strong>
          <Button type="link" icon={<ShieldCheck size={14} />} onClick={onProtocols}>
            详情
          </Button>
        </div>
        {protocolChips.length === 0 ? (
          <Text type="secondary">未声明</Text>
        ) : (
          <div className="provider-protocol-chips">
            {protocolChips.map((item) => (
              <Tooltip key={item.protocol} title={item.tooltip}>
                <button
                  type="button"
                  className={`provider-protocol-chip is-${item.tone}`}
                  onClick={onProtocols}
                >
                  <span>{item.label}</span>
                  <em>{item.statusLabel}</em>
                </button>
              </Tooltip>
            ))}
          </div>
        )}
      </section>

      <section className="provider-models-block">
        <div className="provider-models-head">
          <strong>模型</strong>
          <span className="provider-models-count">
            {modelsState.status === 'waiting' || modelsState.status === 'loading'
              ? '检测中'
              : modelsState.status === 'error'
                ? '读取失败'
                : modelsState.status === 'ready'
                  ? filtering
                    ? `${filteredModels.length}/${totalModels}`
                    : `${linkedModels}/${totalModels}`
                  : '—'}
          </span>
        </div>

        {modelsState.status === 'error' ? (
          <div className="provider-models-status is-error">{modelsState.error || '读取失败'}</div>
        ) : null}

        {modelsReady ? (
          <>
            <Input
              allowClear
              value={modelSearch}
              prefix={<Search size={14} />}
              className="provider-models-search"
              placeholder="筛选模型"
              aria-label="筛选模型"
              onChange={(event) => setModelSearch(event.target.value)}
            />
            <div
              className={[
                'provider-models-panel',
                modelsExpanded || filtering ? 'is-expanded' : 'is-collapsed',
                canExpand && !modelsExpanded ? 'has-fade' : ''
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {sortedModels.length === 0 ? (
                <div className="provider-models-status">无模型</div>
              ) : visibleModels.length === 0 ? (
                <div className="provider-models-status">没有匹配的模型</div>
              ) : (
                <div className="provider-models-grid" role="list">
                  {visibleModels.map((model) => {
                    const configured = configuredModelIDs.has(model.id);
                    const displayName = model.displayName?.trim() || model.id;
                    const description =
                      model.id !== displayName ? model.id : model.ownedBy?.trim() || undefined;
                    return (
                      <CheckCard
                        key={model.id}
                        size="small"
                        bordered
                        checked={configured}
                        className="provider-model-checkcard"
                        title={displayName}
                        description={description}
                        extra={
                          <Tag variant="filled" color={configured ? 'green' : 'default'}>
                            {configured ? '已选' : '可选'}
                          </Tag>
                        }
                        onClick={() => (configured ? onViewModel(model) : onAddModel(model))}
                      />
                    );
                  })}
                </div>
              )}
            </div>
            {canExpand || (modelsExpanded && !filtering) ? (
              <button type="button" className="provider-models-toggle" onClick={onToggleModels}>
                {modelsExpanded ? (
                  <>
                    收起 <ChevronUp size={14} />
                  </>
                ) : (
                  <>
                    展开全部 {totalModels} 个 <ChevronDown size={14} />
                  </>
                )}
              </button>
            ) : null}
          </>
        ) : null}
      </section>
    </ProCard>
  );
}

type ProtocolPhase = AutomaticProtocolCheckPhase | ProviderProtocolVerificationState;

function protocolPhaseDisplay(
  phase: ProtocolPhase,
  automaticMessage?: string,
  latest?: ProviderProtocolCheckEvidence
): {
  phase: ProtocolPhase;
  statusLabel: string;
  tone: 'ok' | 'warn' | 'danger' | 'muted' | 'busy';
  tooltip: string;
} {
  const statusLabel =
    phase === 'checking'
      ? '检测中'
      : phase === 'error'
        ? '检测异常'
        : phase === 'passed'
          ? '已确认'
          : phase === 'failed'
            ? '异常'
            : phase === 'stale'
              ? '需重检'
              : '待检测';
  const tone =
    phase === 'checking'
      ? 'busy'
      : phase === 'passed'
        ? 'ok'
        : phase === 'failed' || phase === 'error'
          ? 'danger'
          : phase === 'stale'
            ? 'warn'
            : 'muted';
  const tooltip = automaticMessage
    ? automaticMessage
    : latest
      ? `${latest.endpointPath} · HTTP ${latest.statusCode || '—'} · ${formatFullDateTime(latest.createdAt)}`
      : phase === 'checking'
        ? '正在后台检测该协议接口'
        : '尚无协议检测记录';
  return { phase, statusLabel, tone, tooltip };
}

function aggregateProtocolHealth(phases: ProtocolPhase[]): { label: string; color?: string } {
  if (phases.length === 0) return { label: '未检测' };
  if (phases.some((phase) => phase === 'checking')) return { label: '检测中', color: 'processing' };
  if (phases.some((phase) => phase === 'failed' || phase === 'error')) {
    return { label: '异常', color: 'red' };
  }
  if (phases.some((phase) => phase === 'stale')) return { label: '需重检', color: 'orange' };
  if (phases.every((phase) => phase === 'passed')) return { label: '正常', color: 'green' };
  return { label: '待检测' };
}

function ProtocolCheckPanel({
  provider,
  evidence,
  loading,
  error,
  checkingProtocol,
  onRetry,
  onCheck
}: {
  provider: ProviderView;
  evidence: ProviderProtocolCheckEvidence[];
  loading: boolean;
  error: ReturnType<typeof useProviderProtocolChecks>['error'];
  checkingProtocol?: ModelProtocol;
  onRetry: () => void;
  onCheck: (protocol: ModelProtocol) => Promise<void>;
}) {
  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {provider.status !== 'active' ? (
        <Alert showIcon type="warning" title="供应商已停用，无法执行新检测" />
      ) : null}
      <QueryState
        isLoading={loading}
        error={error}
        data={MODEL_PROTOCOL_OPTIONS.map((option) => option.value)}
        isEmpty={(protocols) => protocols.length === 0}
        onRetry={onRetry}
        emptyDescription="暂无平台协议"
      >
        {(protocols) => (
          <div className="provider-protocol-panel">
            {protocols.map((protocol) => {
              const latest = latestProtocolCheck(evidence, protocol);
              const detail = PROTOCOL_DETAILS[protocol];
              return (
                <div key={protocol} className="provider-protocol-row">
                  <div className="provider-protocol-row-copy">
                    <strong>{detail.label}</strong>
                    <Tooltip title={protocol}>
                      <Text type="secondary">{detail.endpoint}</Text>
                    </Tooltip>
                    <ProtocolCheckConclusion provider={provider} evidence={latest} />
                    {latest ? (
                      <Text type="secondary">
                        HTTP {latest.statusCode || '—'} · {latest.latencyMs} ms ·{' '}
                        {formatFullDateTime(latest.createdAt)}
                      </Text>
                    ) : (
                      <Text type="secondary">尚无检测记录</Text>
                    )}
                  </div>
                  <Button
                    size="small"
                    type="primary"
                    icon={<RefreshCw size={13} />}
                    disabled={provider.status !== 'active'}
                    loading={checkingProtocol === protocol}
                    onClick={() => void onCheck(protocol)}
                  >
                    检测
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </QueryState>
    </Space>
  );
}

function ProtocolCheckConclusion({
  provider,
  evidence
}: {
  provider: ProviderView;
  evidence?: ProviderProtocolCheckEvidence;
}) {
  const state = protocolCheckState(provider, evidence);
  if (state === 'unverified') return <Tag>未检测</Tag>;
  if (state === 'stale') return <Tag color="orange">配置已变更，需重检</Tag>;
  if (state === 'failed') {
    return (
      <Space orientation="vertical" size={0}>
        <Tag color="red">未确认接口</Tag>
        {evidence?.failureKind ? (
          <Text type="secondary">{FAILURE_LABELS[evidence.failureKind]}</Text>
        ) : null}
      </Space>
    );
  }
  return (
    <Space orientation="vertical" size={0}>
      <Tag color="green">接口存在</Tag>
      {evidence?.failureKind ? (
        <Text type="secondary">{FAILURE_LABELS[evidence.failureKind]}</Text>
      ) : null}
    </Space>
  );
}

function credentialStatusLabel(status?: ProviderView['credentialStatus']) {
  if (status === 'ok') return '已配置';
  if (status === 'missing') return '未配置';
  if (status === 'unavailable') return '不可用';
  return '未知';
}

export function ModelListCheckModal({
  provider,
  result,
  loading,
  error,
  search,
  configuredModelIDs,
  onCheck,
  onSearchChange,
  onAddModel,
  onViewModel,
  onClose
}: {
  provider?: ProviderView;
  result?: DiscoverProviderModelsResponse;
  loading: boolean;
  error: ReturnType<typeof useCheckProviderModels>['error'];
  search: string;
  configuredModelIDs: ReadonlySet<string>;
  onCheck: () => Promise<void>;
  onSearchChange: (value: string) => void;
  onAddModel: (provider: ProviderView, model: DiscoveredProviderModel) => void;
  onViewModel: (provider: ProviderView, model: DiscoveredProviderModel) => void;
  onClose: () => void;
}) {
  const models = result?.data ?? result?.models ?? [];
  const drawerWidth = useResponsiveDrawerWidth('72vw');
  return (
    <Drawer
      className="provider-model-check-drawer"
      title={provider ? `${provider.name} · 模型列表检测` : '模型列表检测'}
      open={Boolean(provider)}
      size={drawerWidth}
      extra={
        <Button
          type="primary"
          icon={<RefreshCw size={14} />}
          loading={loading}
          onClick={() => void onCheck()}
        >
          {result ? '重新读取' : '读取模型'}
        </Button>
      }
      destroyOnHidden
      onClose={onClose}
    >
      {provider ? (
        <div className="provider-model-check-drawer-body">
          <QueryState
            isLoading={loading}
            error={error}
            data={result ? models : undefined}
            isEmpty={(items) => items.length === 0}
            onRetry={() => void onCheck()}
            emptyDescription={result ? '未返回模型' : '暂无数据'}
          >
            {(items) => {
              const visibleModels = sortDiscoveredModels(filterDiscoveredModels(items, search));
              return (
                <div className="provider-model-picker">
                  <div className="provider-model-picker-head">
                    <Text strong>选择模型</Text>
                    <Input
                      allowClear
                      value={search}
                      prefix={<Search size={15} />}
                      className="provider-model-picker-search"
                      placeholder="搜索模型"
                      aria-label="搜索模型"
                      onChange={(event) => onSearchChange(event.target.value)}
                    />
                  </div>
                  {visibleModels.length > 0 ? (
                    <div className="provider-model-picker-grid" role="list">
                      {visibleModels.map((model) => {
                        const configured = configuredModelIDs.has(model.id);
                        const displayName = model.displayName?.trim() || model.id;
                        const meta = [
                          model.id !== displayName ? model.id : undefined,
                          model.ownedBy ? `所有者 ${model.ownedBy}` : undefined,
                          model.contextLength != null
                            ? `上下文 ${formatTokenWindow(model.contextLength)}`
                            : undefined
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <button
                            key={model.id}
                            type="button"
                            role="listitem"
                            className={`provider-model-picker-item${configured ? ' is-configured' : ''}`}
                            aria-label={`${configured ? '查看' : '配置'}模型 ${displayName}`}
                            onClick={() =>
                              configured
                                ? onViewModel(provider, model)
                                : onAddModel(provider, model)
                            }
                          >
                            <span className="provider-model-picker-item-copy">
                              <span className="provider-model-picker-item-title">
                                <span>{displayName}</span>
                                <Tag variant="filled" color={configured ? 'green' : 'blue'}>
                                  {configured ? '已配置' : '去配置'}
                                </Tag>
                              </span>
                              {meta ? (
                                <span className="provider-model-picker-item-meta">{meta}</span>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="provider-model-picker-empty">没有匹配的模型</div>
                  )}
                </div>
              );
            }}
          </QueryState>
        </div>
      ) : null}
    </Drawer>
  );
}

function rateLabel(value: number) {
  return value > 0 ? value.toLocaleString('zh-CN') : '不限';
}

function isFormValidationError(error: unknown) {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'errorFields' in error &&
    Array.isArray((error as { errorFields?: unknown[] }).errorFields)
  );
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiError && apiProblemCode(error) === 'modelhub_invalid_provider_url') {
    return '连接地址无效：请使用 http:// 或 https:// 开头的公网地址';
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
