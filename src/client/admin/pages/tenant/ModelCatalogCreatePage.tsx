import { Alert, App, Button, Form, Space, Steps, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  catalogApi,
  providersApi,
  type CreateCatalogRequest,
  type ModelProtocol,
  type ModelProtocolCapability,
  type ProtocolRouteEdge
} from '@tlaic/shared/api';
import { useAuth } from '@tlaic/shared/auth';
import {
  DEFAULT_MODEL_PRICE_INPUT_UNIT,
  createCatalogProtocolSeedFromRouteEdges,
  defaultProtocolRouteGraph,
  formatTokenWindow,
  hasOpenProtocolRoute,
  parseTokenWindow,
  protocolRouteProtocolLabel
} from '@tlaic/shared/domain';
import { useCreateCatalog, useModelSpecs, useProviders } from '@tlaic/shared/hooks';
import {
  ModelCatalogForm,
  ProtocolRouteGraphView,
  defaultModelCatalogPriceTierValue,
  type ModelCatalogFormValues,
  type ModelCatalogProviderOption
} from '@tlaic/shared/ui';
import { ProPageContainer } from '@tlaic/shared/ui';
import {
  buildModelPriceTiersPayload,
  matchProviderModelSpec,
  providerModelCatalogDefaults,
  providerModelDraftFromSearchParams
} from './ModelsPage';
import './ModelCatalogCreatePage.css';
import { tenantRoute, useAdminRouteQuery } from '../../routing';

import { normalizeInferencePricing } from '@tlaic/shared/ui';

const { Text } = Typography;

type CatalogForm = ModelCatalogFormValues & {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
};

const STEP_ITEMS = [
  { title: '标准资产' },
  { title: '渠道信息' },
  { title: '协议路由' },
  { title: '价格' }
] as const;

const STEP_FIELDS: Array<Array<keyof CatalogForm>> = [
  ['modelSpecId'],
  ['providerId', 'upstreamModelId', 'upstreamModelName'],
  [],
  ['priceUnit', 'priceTiers']
];

export default function ModelCatalogCreatePage() {
  const { tid: routeTenantId } = useAdminRouteQuery();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { message } = App.useApp();
  const tenantId = routeTenantId || user?.tenantId || '';

  const providersQuery = useProviders();
  const modelSpecsQuery = useModelSpecs();
  const createCatalog = useCreateCatalog();

  const [form] = Form.useForm<CatalogForm>();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [checkingUpstreamModel, setCheckingUpstreamModel] = useState(false);
  const [draftRouteEdges, setDraftRouteEdges] = useState<ProtocolRouteEdge[]>(
    () => defaultProtocolRouteGraph('draft').edges
  );
  const [draftApplied, setDraftApplied] = useState(false);

  const selectedProviderId = Form.useWatch('providerId', form) as string | undefined;
  const providers = providersQuery.data ?? [];
  const providersById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const selectedProvider = selectedProviderId ? providersById.get(selectedProviderId) : undefined;

  const catalogProviderOptions = useMemo<ModelCatalogProviderOption[]>(
    () =>
      providers.map((p) => ({
        label: p.name,
        value: p.id,
        searchLabel: `${p.providerKey} ${p.name} ${p.baseUrl}`
      })),
    [providers]
  );

  const seedPreview = useMemo(
    () => createCatalogProtocolSeedFromRouteEdges(draftRouteEdges),
    [draftRouteEdges]
  );

  useEffect(() => {
    if (draftApplied || providersQuery.isLoading || modelSpecsQuery.isLoading) return;
    const draft = providerModelDraftFromSearchParams(searchParams);
    const providerFromQuery = searchParams.get('provider')?.trim() || undefined;

    form.setFieldsValue({
      modelSource: 'unknown',
      priceUnit: DEFAULT_MODEL_PRICE_INPUT_UNIT,
      priceTiers: [defaultModelCatalogPriceTierValue()]
    });

    if (draft && providersById.has(draft.providerId)) {
      const matchedSpec = matchProviderModelSpec(modelSpecsQuery.data ?? [], draft);
      form.setFieldsValue(providerModelCatalogDefaults(draft, matchedSpec));
      if (matchedSpec) {
        message.success(`已自动匹配平台标准模型 ${matchedSpec.baseModelName}`);
      }
    } else if (providerFromQuery && providersById.has(providerFromQuery)) {
      form.setFieldsValue({ providerId: providerFromQuery });
    }

    const next = new URLSearchParams(searchParams);
    next.delete('create');
    next.delete('upstreamModelId');
    next.delete('upstreamModelName');
    next.delete('contextLength');
    next.delete('provider');
    if ([...next.keys()].length !== [...searchParams.keys()].length) {
      setSearchParams(next, { replace: true });
    }
    setDraftApplied(true);
  }, [
    draftApplied,
    form,
    message,
    modelSpecsQuery.data,
    modelSpecsQuery.isLoading,
    providersById,
    providersQuery.isLoading,
    searchParams,
    setSearchParams
  ]);

  const modelsListPath = tenantRoute(tenantId, 'models');

  const handleCheckUpstreamModel = async () => {
    try {
      const providerId = form.getFieldValue('providerId') as string | undefined;
      const upstreamModelID = String(form.getFieldValue('upstreamModelId') ?? '').trim();
      if (!providerId) {
        message.error('请先选择供应商');
        return;
      }
      if (!upstreamModelID) {
        message.error('请输入上游模型 ID');
        return;
      }
      setCheckingUpstreamModel(true);
      const response = await providersApi.discoverModels({ providerId });
      const upstreamModels = response.data ?? [];
      const exactMatch = upstreamModels.find(
        (item) => (item.id || item.displayName || '').trim() === upstreamModelID
      );
      if (exactMatch) {
        if (!form.getFieldValue('upstreamModelName')?.trim()) {
          form.setFieldValue('upstreamModelName', exactMatch.displayName || exactMatch.id);
        }
        if (!form.getFieldValue('contextLength') && exactMatch.contextLength) {
          form.setFieldValue('contextLength', formatTokenWindow(exactMatch.contextLength));
        }
        message.success(`已在上游模型列表中找到 ${upstreamModelID}`);
        return;
      }
      message.warning('未在上游模型列表中找到该 ID，仍可保存，请确认供应商支持该调用 ID');
    } catch (err) {
      message.error((err as Error).message || '上游模型校验失败');
    } finally {
      setCheckingUpstreamModel(false);
    }
  };

  const validateRouteStep = () => {
    if (!selectedProviderId) {
      message.error('请先选择供应商');
      return false;
    }
    if (!hasOpenProtocolRoute(draftRouteEdges)) {
      message.error('请至少开通一条协议通路（原生或通路）');
      return false;
    }
    if (!seedPreview.ok) {
      message.error(seedPreview.reason);
      return false;
    }
    return true;
  };

  const goNext = async () => {
    const fields = STEP_FIELDS[step];
    if (fields.length > 0) {
      try {
        await form.validateFields(fields);
      } catch {
        return;
      }
    }
    if (step === 2 && !validateRouteStep()) return;
    setStep((current) => Math.min(current + 1, STEP_ITEMS.length - 1));
  };

  const goPrev = () => setStep((current) => Math.max(current - 1, 0));

  const buildCreatePayload = (values: CatalogForm): CreateCatalogRequest | null => {
    const seed = createCatalogProtocolSeedFromRouteEdges(draftRouteEdges);
    if (!seed.ok) {
      message.error(seed.reason);
      return null;
    }
    const tiersPayload = buildModelPriceTiersPayload(
      values.priceTiers,
      values.priceUnit ?? DEFAULT_MODEL_PRICE_INPUT_UNIT
    );
    if (!tiersPayload) {
      message.error('请至少配置一档价格，且输入、输出分段区间均需连续');
      return null;
    }
    const { priceTiers, flat } = tiersPayload;
    const baseModelName = values.baseModelName?.trim() || values.displayName?.trim() || '';
    const modelIdentifier = values.upstreamModelId?.trim() || baseModelName;
    const upstreamModelName = values.upstreamModelName?.trim() || modelIdentifier;
    const displayName = values.displayName?.trim() || baseModelName || modelIdentifier;
    return {
      webSearchEnabled: values.webSearchEnabled ?? true,
      inferencePricing: normalizeInferencePricing(values.inferencePricing),
      providerId: values.providerId ?? '',
      modelSpecId: values.modelSpecId,
      upstreamModelId: modelIdentifier,
      upstreamModelName,
      baseModelName: baseModelName || modelIdentifier,
      displayName,
      modelVendor: values.modelVendor?.trim() || undefined,
      modelTypes: values.modelTypes ?? [],
      modelFeatures: values.capabilities ?? [],
      contextLength: parseTokenWindow(values.contextLength) ?? undefined,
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
      priceTiers
    };
  };

  const handleSubmit = async () => {
    try {
      await form.validateFields();
    } catch {
      setStep(0);
      return;
    }
    if (!validateRouteStep()) {
      setStep(2);
      return;
    }
    const values = form.getFieldsValue(true) as CatalogForm;
    const payload = buildCreatePayload(values);
    if (!payload) {
      setStep(2);
      return;
    }
    setSubmitting(true);
    try {
      const created = await createCatalog.mutateAsync(payload);
      await catalogApi.putProtocolRouteGraph(created.id, {
        modelId: created.id,
        protocols: defaultProtocolRouteGraph(created.id).protocols,
        edges: draftRouteEdges.map((edge) => ({
          ingressProtocol: edge.ingressProtocol,
          upstreamProtocol: edge.upstreamProtocol,
          strategy: edge.strategy
        }))
      });
      message.success('渠道模型已创建');
      navigate(`${modelsListPath}?id=${encodeURIComponent(created.id)}`, { replace: true });
    } catch (err) {
      message.error((err as Error).message || '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ProPageContainer surface="admin" className="model-catalog-create-page">
      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
        <div className="model-catalog-create-header">
          <div>
            <Text strong style={{ fontSize: 16 }}>
              新增渠道模型
            </Text>
            <div>
              <Text type="secondary">分步配置标准资产、渠道、协议路由图与价格</Text>
            </div>
          </div>
          <Button onClick={() => navigate(modelsListPath)}>返回列表</Button>
        </div>

        <Steps current={step} items={[...STEP_ITEMS]} responsive />

        <Form form={form} layout="vertical" className="model-catalog-create-form">
          <div style={{ display: step === 0 ? 'block' : 'none' }}>
            <ModelCatalogForm<CatalogForm>
              form={form}
              omitFormWrapper
              sections={['asset']}
              priceMode="tiers"
              providerOptions={catalogProviderOptions}
              modelSpecs={modelSpecsQuery.data ?? []}
            />
          </div>

          <div style={{ display: step === 1 ? 'block' : 'none' }}>
            <ModelCatalogForm<CatalogForm>
              form={form}
              omitFormWrapper
              sections={['channel']}
              priceMode="tiers"
              providerOptions={catalogProviderOptions}
              modelSpecs={modelSpecsQuery.data ?? []}
              providerPlaceholder="先在「API 与供应商」接入"
              configSubtitle="选择供应商，并填写该渠道实际接受的模型 ID 与名称。"
              checkingModel={checkingUpstreamModel}
              onCheckModel={() => void handleCheckUpstreamModel()}
            />
          </div>

          <div style={{ display: step === 2 ? 'block' : 'none' }}>
            <Space orientation="vertical" size={12} style={{ width: '100%' }}>
              {!selectedProviderId ? (
                <Alert showIcon type="warning" title="请先完成渠道信息中的供应商选择" />
              ) : null}
              {seedPreview.ok ? (
                seedPreview.translatedLaneOnly ? (
                  <Alert
                    showIcon
                    type="info"
                    title={`仅开通转换通路：${seedPreview.supportedProtocols
                      .map((protocol) => protocolRouteProtocolLabel(protocol))
                      .join('、')}`}
                    description="该模型没有原生协议边；调用方经 OpenAI Chat 兼容入口接入，由网关翻译到上游通路执行。"
                  />
                ) : (
                  <Alert
                    showIcon
                    type="info"
                    title={`将开通原生协议：${seedPreview.supportedProtocols
                      .map((protocol) => protocolRouteProtocolLabel(protocol))
                      .join('、')}`}
                    description="创建时写入原生边种子；完整路由图（含通路）随后一并保存。"
                  />
                )
              ) : hasOpenProtocolRoute(draftRouteEdges) ? (
                <Alert showIcon type="error" title={seedPreview.reason} />
              ) : (
                <Alert
                  showIcon
                  type="warning"
                  title="尚未开通任何协议通路"
                  description="请从左侧客户端协议连到右侧上游协议，或右键将边设为原生 / 通路。"
                />
              )}
              <ProtocolRouteGraphView
                mode="edit"
                graph={{
                  modelId: 'draft',
                  protocols: defaultProtocolRouteGraph('draft').protocols,
                  edges: draftRouteEdges
                }}
                providerName={selectedProvider?.name}
                providerBaseUrl={selectedProvider?.baseUrl}
                onChange={setDraftRouteEdges}
              />
            </Space>
          </div>

          <div style={{ display: step === 3 ? 'block' : 'none' }}>
            <ModelCatalogForm<CatalogForm>
              form={form}
              omitFormWrapper
              sections={['pricing']}
              priceMode="tiers"
              providerOptions={catalogProviderOptions}
              modelSpecs={modelSpecsQuery.data ?? []}
            />
          </div>
        </Form>

        <Space wrap className="model-catalog-create-actions">
          <Button disabled={step === 0 || submitting} onClick={goPrev}>
            上一步
          </Button>
          {step < STEP_ITEMS.length - 1 ? (
            <Button type="primary" onClick={() => void goNext()}>
              下一步
            </Button>
          ) : (
            <Button type="primary" loading={submitting} onClick={() => void handleSubmit()}>
              创建
            </Button>
          )}
        </Space>
      </Space>
    </ProPageContainer>
  );
}
