import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ManagementToolbarContext } from '@keeco/shared/auth/ManagementScopeContext';
import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  DiscoveredProviderModel,
  ModelProtocol,
  ProviderProtocolCheckEvidence,
  ProviderProtocolCheckFailureKind,
  ProviderView,
  UpdateProviderRequest,
  apiProblemCode,
  providersApi
} from '@keeco/shared/api';
import {
  MEDIA_INFERENCE_INTERFACES,
  formatFullDateTime,
  latestProviderProtocolCheckEvidence,
  providerProtocolVerificationState,
  type ProviderProtocolVerificationState
} from '@keeco/shared/domain';
import {
  useCatalog,
  useCheckProviderProtocol,
  useCreateProvider,
  useDeleteProvider,
  useProviderProtocolChecks,
  useProviders,
  useUpdateProvider
} from '@keeco/shared/hooks';
import {
  Alert,
  App,
  Button,
  Drawer,
  Dropdown,
  Form,
  QueryState,
  Select,
  Space,
  Grid,
  Pagination,
  InlineTabs,
  Tag,
  Tooltip,
  Typography,
  useHighImpactConfirm
} from '@keeco/components/basic';
import {
  MODEL_PROTOCOL_OPTIONS,
  ProPageContainer,
  ProviderConfigFields,
  buildProviderMutation,
  isHttpOrHttpsUrl,
  type ProviderFormValues
} from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { ChevronDown } from 'lucide-react';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { rebaseAdminHref, tenantRoute, useAdminRouteQuery } from '../../routing';
import { openModelDetailInNewTab } from './modelDetailNavigation';
import { filterDiscoveredModels, sortDiscoveredModels } from './modelDiscoverySelection';

export { buildProviderMutation, isHttpOrHttpsUrl };
export type { ProviderFormValues };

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
    note: '相对 BaseURL；Ark 连接地址需包含版本路径（如 /api/v3）'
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

type ProviderDrawerTab = 'config' | 'protocols' | 'models';

export default function ProvidersPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { tid: tenantId } = useAdminRouteQuery();
  const highImpact = useHighImpactConfirm();
  const [editor, setEditor] = useState<ProviderEditorState>({ open: false, mode: 'create' });
  const [drawerTab, setDrawerTab] = useState<ProviderDrawerTab>('config');
  const compact = Grid.useBreakpoint().md === false;
  const tenantName = useContext(ManagementToolbarContext)?.name || tenantId;
  const [dirty, setDirty] = useState(false);
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const directoryRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const directoryScroll = useRef(0);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [form] = Form.useForm<ProviderFormValues>();
  const [providerSearchQuery, setProviderSearchQuery] = useState('');
  const [providerStatusFilter, setProviderStatusFilter] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);

  const providersQuery = useProviders();
  const catalogQuery = useCatalog();
  const createProvider = useCreateProvider();
  const updateProvider = useUpdateProvider();
  const deleteProvider = useDeleteProvider();
  const protocolChecks = useProviderProtocolChecks(
    editor.open && editor.mode === 'edit' ? editor.providerId : undefined
  );
  const checkProtocol = useCheckProviderProtocol();

  const providerRows = providersQuery.data ?? [];
  const catalog = catalogQuery.data ?? [];
  const editingProvider =
    editor.open && editor.mode === 'edit'
      ? providerRows.find((provider) => provider.id === editor.providerId)
      : undefined;
  const modelCountsByProvider = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of catalog) {
      counts.set(model.providerId, (counts.get(model.providerId) ?? 0) + 1);
    }
    return counts;
  }, [catalog]);
  const drawerConfiguredModelIDs = useMemo(
    () =>
      new Set(
        catalog
          .filter(
            (model) =>
              editor.open && editor.mode === 'edit' && model.providerId === editor.providerId
          )
          .map((model) => model.upstreamModelId)
      ),
    [catalog, editor]
  );
  const filteredProviderRows = useMemo(() => {
    let rows = providerRows;
    if (providerStatusFilter) {
      rows = rows.filter((p) => p.status === providerStatusFilter);
    }
    if (providerSearchQuery.trim()) {
      const q = providerSearchQuery.trim().toLowerCase();
      rows = rows.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.providerKey?.toLowerCase().includes(q) ||
          p.baseUrl.toLowerCase().includes(q)
      );
    }
    return rows;
  }, [providerRows, providerSearchQuery, providerStatusFilter]);
  const saving = createProvider.isPending || updateProvider.isPending;
  const rememberDirectory = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    directoryScroll.current = directoryRef.current?.closest('.console-page-scroll')?.scrollTop ?? 0;
    setDirty(false);
    setSaveError(null);
  };
  useEffect(() => {
    if (!editor.open) return;
    if (compact) directoryRef.current?.closest('.console-page-scroll')?.scrollTo(0, 0);
    detailHeading.current?.focus({ preventScroll: true });
  }, [compact, editor]);

  const closeEditor = () => {
    form.resetFields();
    setEditor({ open: false, mode: 'create' });
    setDrawerTab('config');
    setSaveError(null);
    requestAnimationFrame(() => {
      directoryRef.current?.closest('.console-page-scroll')?.scrollTo(0, directoryScroll.current);
      const target = opener.current;
      if (target?.isConnected && directoryRef.current?.contains(target))
        target.focus({ preventScroll: true });
      else
        directoryRef.current
          ?.querySelector<HTMLInputElement>('input')
          ?.focus({ preventScroll: true });
    });
  };

  const openCreate = () => {
    rememberDirectory();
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
    setEditor({ open: true, mode: 'create' });
  };

  const openEdit = (provider: ProviderView, tab: ProviderDrawerTab = 'config') => {
    rememberDirectory();
    form.resetFields();
    form.setFieldsValue({
      providerKey: provider.providerKey,
      name: provider.name,
      baseUrl: provider.baseUrl,
      apiKey: '',
      rpmLimit: provider.rpmLimit ?? 0,
      tpmLimit: provider.tpmLimit ?? 0,
      status: provider.status
    });
    setDrawerTab(tab);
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
      setDrawerTab('config');
      setSaveError(errorMessage(error, '保存供应商失败'));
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
    if (!editingProvider || checkProtocol.isPending) return;
    try {
      const result = await checkProtocol.mutateAsync({ providerId: editingProvider.id, protocol });
      if (result.endpointExists) {
        message.success('接口存在');
      } else {
        message.warning('未确认接口');
      }
    } catch (error) {
      message.error(errorMessage(error, '协议接口检测失败'));
    }
  };

  const manageModels = (provider: ProviderView, query?: string) => {
    navigate(
      rebaseAdminHref(
        tenantRoute(tenantId, 'models', { provider: provider.id, q: query }),
        pathname
      )
    );
  };

  const addDiscoveredModel = (provider: ProviderView, model: DiscoveredProviderModel) => {
    const params = providerModelDraftSearchParams(provider.id, model);
    navigate(
      rebaseAdminHref(tenantRoute(tenantId, 'models/new', Object.fromEntries(params)), pathname)
    );
  };

  const viewConfiguredModel = (provider: ProviderView, model: DiscoveredProviderModel) => {
    const matches = catalog.filter(
      (record) => record.providerId === provider.id && record.upstreamModelId === model.id
    );
    if (matches.length === 1) {
      openModelDetailInNewTab(tenantId, matches[0].id);
    } else {
      manageModels(provider, model.id);
    }
  };

  const isEditMode = editor.open && editor.mode === 'edit';

  const apiKeyLabelForEdit =
    isEditMode && editingProvider
      ? `API Key · ${credentialStatusLabel(editingProvider.credentialStatus)}`
      : undefined;

  const configForm = (
    <Form
      form={form}
      layout="vertical"
      disabled={saving}
      onValuesChange={() => setDirty(true)}
      onFinish={saveProvider}
      scrollToFirstError={{ focus: true }}
    >
      <ProviderConfigFields
        editing={isEditMode}
        showStatus={isEditMode}
        requireApiKey={editor.mode === 'create'}
        limitsOptional
        apiKeyLabel={apiKeyLabelForEdit}
        apiKeyPlaceholder={isEditMode ? '留空保持不变' : 'sk-...'}
        apiKeyExtra={isEditMode ? '仅填写新密钥时替换，不回显已保存密钥。' : undefined}
      />
    </Form>
  );

  const detailTitle = isEditMode ? (editingProvider?.name ?? '供应商详情') : '新增供应商';
  const scope = editingProvider?.modelOrigin?.endsWith('personal') ? '个人资源' : '企业资源';
  const title = (
    <h2 ref={detailHeading} tabIndex={-1} className="provider-detail-title">
      {detailTitle}
    </h2>
  );
  const dismiss = () => {
    if (!saving) closeEditor();
  };
  const detailBody = editor.open && (
    <>
      <div className="provider-detail-heading">
        {compact && (
          <Button type="link" onClick={dismiss} disabled={saving}>
            返回
          </Button>
        )}
        {title}
        {!compact && (
          <Button type="link" onClick={dismiss} disabled={saving}>
            关闭
          </Button>
        )}
      </div>
      <p className="provider-resource-scope">{[tenantName, scope].filter(Boolean).join(' · ')}</p>
      {isEditMode && editingProvider ? (
        <InlineTabs
          activeKey={drawerTab}
          onChange={(key) => setDrawerTab(key as ProviderDrawerTab)}
          items={[
            { key: 'config', label: '配置', forceRender: true, children: configForm },
            {
              key: 'protocols',
              label: '协议检测',
              children: (
                <ProtocolCheckPanel
                  provider={editingProvider}
                  evidence={protocolChecks.data ?? []}
                  loading={protocolChecks.isLoading}
                  error={protocolChecks.error}
                  checkingProtocol={
                    checkProtocol.isPending ? checkProtocol.variables?.protocol : undefined
                  }
                  onRetry={() => void protocolChecks.refetch()}
                  onCheck={runProtocolCheck}
                />
              )
            },
            {
              key: 'models',
              label: '模型',
              children: (
                <ProviderModelsTab
                  provider={editingProvider}
                  active={drawerTab === 'models'}
                  configuredModelIDs={drawerConfiguredModelIDs}
                  configuredCount={modelCountsByProvider.get(editingProvider.id) ?? 0}
                  catalogReady={Boolean(catalogQuery.data) && !catalogQuery.error}
                  onManage={() => manageModels(editingProvider)}
                  onAddModel={(model) => addDiscoveredModel(editingProvider, model)}
                  onViewModel={(model) => viewConfiguredModel(editingProvider, model)}
                />
              )
            }
          ]}
        />
      ) : editor.mode === 'create' ? (
        configForm
      ) : (
        <Alert type="warning" title="供应商已不可用" />
      )}
    </>
  );
  const footer = drawerTab === 'config' && (editingProvider || editor.mode === 'create') && (
    <div className="provider-footer">
      <ProviderSaveErrorAlert error={saveError} />
      <div className="provider-footer-actions">
        {dirty && <span className="provider-dirty">有未保存修改</span>}
        <Button type="link" disabled={saving} onClick={dismiss}>
          取消
        </Button>
        <Button type="primary" loading={saving} onClick={() => form.submit()}>
          {saveError ? '重试保存' : '保存'}
        </Button>
      </div>
    </div>
  );
  const page = Math.min(current, Math.max(1, Math.ceil(filteredProviderRows.length / pageSize)));
  const visibleRows = filteredProviderRows.slice((page - 1) * pageSize, page * pageSize);
  return (
    <ProPageContainer surface="admin" className="tenant-endpoints-page">
      {highImpact.node}
      <div ref={directoryRef} hidden={compact && editor.open}>
        <div className="provider-page-toolbar">
          <div className="provider-filters">
            <UnifiedSearchInput
              className="provider-directory-search"
              value={providerSearchQuery}
              placeholder="搜索名称、标识或地址"
              onChange={(query) => {
                setProviderSearchQuery(query);
                setCurrent(1);
              }}
            />
            <Select
              className="provider-status-filter"
              value={providerStatusFilter || undefined}
              aria-label="供应商状态"
              placeholder="全部状态"
              allowClear
              options={[
                { label: '启用', value: 'active' },
                { label: '停用', value: 'disabled' }
              ]}
              onChange={(value) => {
                setProviderStatusFilter(value ?? '');
                setCurrent(1);
              }}
            />
            <Button
              type="link"
              onClick={() => {
                setProviderSearchQuery('');
                setProviderStatusFilter('');
                setCurrent(1);
              }}
            >
              重置
            </Button>
          </div>
          <div className="provider-toolbar-actions">
            <Button
              variant="outlined"
              loading={providersQuery.isFetching}
              onClick={() => void providersQuery.refetch()}
            >
              刷新
            </Button>
            <Button type="primary" onClick={openCreate}>
              新增供应商
            </Button>
          </div>
        </div>
        <QueryState
          isLoading={providersQuery.isLoading}
          error={providersQuery.error}
          data={filteredProviderRows}
          isEmpty={(rows) => !rows.length}
          onRetry={() => void providersQuery.refetch()}
          emptyDescription={providerRows.length ? '无匹配供应商' : '暂无供应商'}
        >
          {() => (
            <>
              <table className="provider-directory" aria-label="供应商">
                <thead>
                  <tr>
                    {['供应商', '连接地址', '状态', '凭据', '协议检测', '已配置模型', '操作'].map(
                      (label) => (
                        <th scope="col" key={label}>
                          {label}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((provider) => {
                    const count = modelCountsByProvider.get(provider.id) ?? 0;
                    const catalogReady = Boolean(catalogQuery.data) && !catalogQuery.error;
                    const deleteReason = !catalogReady
                      ? '尚未确认关联模型'
                      : count
                        ? `仍关联 ${count} 个模型，请先解除模型绑定`
                        : undefined;
                    return (
                      <tr key={provider.id}>
                        <td className="provider-identity">
                          <Button type="link" inline onClick={() => openEdit(provider)}>
                            {provider.name}
                          </Button>
                          <span>{provider.providerKey}</span>
                        </td>
                        <td data-label="连接地址">
                          <span className="provider-address" title={provider.baseUrl}>
                            {provider.baseUrl}
                          </span>
                        </td>
                        <td data-label="状态">{provider.status === 'active' ? '启用' : '停用'}</td>
                        <td data-label="凭据">
                          {credentialStatusLabel(provider.credentialStatus)}
                        </td>
                        <td data-label="协议检测">
                          <ProviderProtocolLink
                            provider={provider}
                            onOpen={() => openEdit(provider, 'protocols')}
                          />
                        </td>
                        <td data-label="已配置模型">
                          {catalogReady ? (
                            <Button inline type="link" onClick={() => manageModels(provider)}>
                              {count.toLocaleString(interfaceLocale())}
                            </Button>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="provider-row-actions">
                          <Button inline type="link" onClick={() => openEdit(provider, 'models')}>
                            模型
                          </Button>
                          <Dropdown
                            trigger={['click']}
                            menu={{
                              items: [
                                {
                                  key: 'delete',
                                  label: <span title={deleteReason}>删除</span>,
                                  disabled: Boolean(deleteReason),
                                  danger: true,
                                  onClick: () => confirmRemoveProvider(provider)
                                }
                              ]
                            }}
                          >
                            <Button type="link" inline aria-haspopup="menu">
                              更多 <ChevronDown size={12} />
                            </Button>
                          </Dropdown>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="provider-pagination">
                <Text type="secondary">共 {filteredProviderRows.length} 个供应商</Text>
                <Pagination
                  size="small"
                  current={page}
                  total={filteredProviderRows.length}
                  pageSize={pageSize}
                  showSizeChanger
                  onChange={(next, size) => {
                    setCurrent(next);
                    setPageSize(size);
                  }}
                />
              </div>
            </>
          )}
        </QueryState>
      </div>
      {editor.open &&
        (compact ? (
          <section className="provider-inline-detail" aria-label={detailTitle}>
            {detailBody}
            {footer}
          </section>
        ) : (
          <Drawer
            open
            headerHidden
            aria-label={detailTitle}
            overlaySize={drawerTab === 'config' ? 'standard' : 'form'}
            onClose={dismiss}
            footer={footer || undefined}
          >
            <div className="provider-detail-body">{detailBody}</div>
          </Drawer>
        ))}
    </ProPageContainer>
  );
}

export function ProviderSaveErrorAlert({ error }: { error: string | null }) {
  return error ? (
    <div role="alert" className="provider-save-error">
      <span>保存失败，修改尚未生效。填写内容已保留。</span>
      <span>{error}</span>
    </div>
  ) : null;
}

function ProviderProtocolLink({
  provider,
  onOpen
}: {
  provider: ProviderView;
  onOpen: () => void;
}) {
  const checks = useProviderProtocolChecks(provider.id);
  const protocols = [...new Set(checks.data?.map((item) => item.protocol))];
  const states = protocols.map((protocol) =>
    protocolCheckState(provider, latestProtocolCheck(checks.data ?? [], protocol))
  );
  const label = checks.isError
    ? '读取失败'
    : checks.isLoading
      ? '读取中'
      : states.includes('stale')
        ? '需重检'
        : states.includes('failed')
          ? '异常'
          : protocols.length
            ? `查看 ${protocols.length} 项`
            : provider.status === 'disabled'
              ? '历史记录'
              : '待检测';
  return (
    <Button inline type="link" onClick={onOpen}>
      {label}
    </Button>
  );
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
  const mediaProtocolSet = useMemo(
    () => new Set<ModelProtocol>(MEDIA_INFERENCE_INTERFACES.map((i) => i.protocol)),
    []
  );
  const allProtocols = MODEL_PROTOCOL_OPTIONS.map((option) => option.value);
  const conversationProtocols = allProtocols.filter((p) => !mediaProtocolSet.has(p));
  const mediaProtocols = allProtocols.filter((p) => mediaProtocolSet.has(p));

  const renderProtocolRows = (protocols: typeof allProtocols) => (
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
              ) : null}
            </div>
            <Button
              variant="outlined"
              disabled={
                provider.status !== 'active' ||
                Boolean(checkingProtocol && checkingProtocol !== protocol)
              }
              loading={checkingProtocol === protocol}
              onClick={() => void onCheck(protocol)}
            >
              检测
            </Button>
          </div>
        );
      })}
    </div>
  );

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <p className="provider-note">检测使用已保存的配置，结果仅确认接口，模型调用仍需单独验证。</p>
      {provider.status !== 'active' ? (
        <Alert showIcon type="warning" title="供应商已停用，无法执行新检测" />
      ) : null}
      <QueryState
        isLoading={loading}
        error={error}
        data={allProtocols}
        isEmpty={(protocols) => protocols.length === 0}
        onRetry={onRetry}
        emptyDescription="暂无平台协议"
      >
        {() => (
          <InlineTabs
            size="small"
            items={[
              {
                key: 'conversation',
                label: '对话与向量',
                children: renderProtocolRows(conversationProtocols)
              },
              {
                key: 'media',
                label: '重排、图像与语音',
                children: renderProtocolRows(mediaProtocols)
              }
            ]}
          />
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

function ProviderModelsTab({
  provider,
  active,
  configuredModelIDs,
  configuredCount,
  catalogReady,
  onManage,
  onAddModel,
  onViewModel
}: {
  provider: ProviderView;
  active: boolean;
  configuredModelIDs: ReadonlySet<string>;
  configuredCount: number;
  catalogReady: boolean;
  onManage: () => void;
  onAddModel: (model: DiscoveredProviderModel) => void;
  onViewModel: (model: DiscoveredProviderModel) => void;
}) {
  const [search, setSearch] = useState('');
  const result = useQuery({
    queryKey: ['provider-model-discovery', provider.id, provider.updatedAt],
    queryFn: () => providersApi.checkModels(provider.id),
    enabled: provider.status === 'active' && active,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const models = result.data?.data ?? result.data?.models ?? [];
  const filtered = filterDiscoveredModels(sortDiscoveredModels(models), search);
  return (
    <section className="provider-models">
      <div className="provider-model-tools">
        <UnifiedSearchInput
          className="provider-model-search"
          value={search}
          onChange={setSearch}
          placeholder="搜索上游模型"
        />
        <Button
          variant="outlined"
          loading={result.isFetching}
          onClick={() => void result.refetch()}
        >
          {result.data || result.isError ? '重新读取' : '读取模型'}
        </Button>
      </div>
      {result.data && (
        <Text type="secondary">
          已读取 {models.length} 个 ·{' '}
          {formatFullDateTime(new Date(result.dataUpdatedAt).toISOString())}
        </Text>
      )}
      <p className="provider-note">读取结果来自供应商，添加到 KeeCo 后仍需完成模型配置。</p>
      {result.isError ? (
        <Alert showIcon type="error" title={errorMessage(result.error, '读取模型失败')} />
      ) : result.isLoading ? (
        <Text type="secondary">正在读取模型</Text>
      ) : !result.data ? (
        <Text type="secondary">尚未读取上游模型</Text>
      ) : (
        <ProviderModelRows
          models={filtered}
          configuredModelIDs={configuredModelIDs}
          catalogReady={catalogReady}
          search={search}
          onAddModel={onAddModel}
          onViewModel={onViewModel}
        />
      )}
      <div className="provider-model-footer">
        <Text type="secondary">
          {catalogReady ? `当前供应商已配置 ${configuredCount} 个模型` : '尚未确认已配置模型'}
        </Text>
        <Button type="link" onClick={onManage}>
          管理全部模型
        </Button>
      </div>
    </section>
  );
}

export function ProviderModelRows({
  models,
  configuredModelIDs,
  catalogReady,
  search,
  onAddModel,
  onViewModel
}: {
  models: DiscoveredProviderModel[];
  configuredModelIDs: ReadonlySet<string>;
  catalogReady: boolean;
  search: string;
  onAddModel: (model: DiscoveredProviderModel) => void;
  onViewModel: (model: DiscoveredProviderModel) => void;
}) {
  if (!models.length)
    return <Text type="secondary">{search.trim() ? '没有匹配的模型' : '未返回模型'}</Text>;
  return (
    <ul className="provider-model-list">
      {models.map((model) => {
        const configured = configuredModelIDs.has(model.id);
        const title = model.displayName?.trim() || model.id;
        return (
          <li key={model.id}>
            <div>
              <strong>{title}</strong>
              {title !== model.id && <span>{model.id}</span>}
            </div>
            <Text type="secondary">
              {catalogReady ? (configured ? '已配置' : '未配置') : '配置状态未知'}
            </Text>
            <Button
              type="link"
              disabled={!catalogReady}
              onClick={() => (configured ? onViewModel(model) : onAddModel(model))}
            >
              {configured ? '查看配置' : '去配置'}
            </Button>
          </li>
        );
      })}
    </ul>
  );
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
