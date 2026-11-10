import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Popover,
  AutoComplete,
  Form,
  Input,
  Modal,
  Select,
  PrimaryActionButton
} from '@keeco/components/basic';
import { SlidersHorizontal, ChevronDown, RefreshCw } from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { selfMaasProvidersApi, type SelfMaasProviderView } from '@keeco/shared/api';
import { createClientCorrelationToken } from '@keeco/shared/api/idempotency';
import type { DiscoveredProviderModel } from '@keeco/shared/api/types';
import {
  saveModelSetup,
  saveModelSetupConnection,
  SetupConnectionError,
  type ModelSetupValues,
  type SetupProgress
} from './modelSetup';
import './modelSetup.css';

export function ModelSetupWizard({
  onClose,
  storageKey,
  embedded = false,
  canConfigure = true,
  onConnected,
  onBusyChange,
  initialProvider
}: {
  onClose(): void;
  storageKey: string;
  embedded?: boolean;
  canConfigure?: boolean;
  onConnected?: () => void;
  onBusyChange?: (busy: boolean) => void;
  initialProvider?: SelfMaasProviderView;
}) {
  const [form] = Form.useForm<ModelSetupValues>();
  const protocol = Form.useWatch('protocol', form);
  const [selectedProvider, setSelectedProvider] = useState<string | undefined>(initialProvider?.id);
  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredProviderModel[]>([]);
  const [discoveryNotice, setDiscoveryNotice] = useState('');
  const [discoveryFailed, setDiscoveryFailed] = useState(false);
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false);
  const modelInput = useRef<ComponentRef<typeof AutoComplete>>(null);
  const working = busy || discovering;
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const [progress] = useState<SetupProgress>(() => ({
    providerId: initialProvider?.id,
    providerKey: `setup-${createClientCorrelationToken().slice('client:'.length)}`
  }));
  const mounted = useRef(true);
  const saving = useRef(false);
  const qc = useQueryClient();
  const providers = useQuery({
    queryKey: ['modelSetup', storageKey, 'providers'],
    queryFn: selfMaasProvidersApi.list,
    enabled: canConfigure,
    retry: false
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onBusyChange?.(working);
  }, [working, onBusyChange]);
  useEffect(() => {
    if (!working && modelOptionsOpen) modelInput.current?.focus();
  }, [working, modelOptionsOpen]);
  const clearDiscovery = () => {
    setDiscoveredModels([]);
    setDiscoveryNotice('');
    setDiscoveryFailed(false);
    setModelOptionsOpen(false);
    setError('');
    form.setFieldValue('upstreamModelId', '');
  };
  const loadModels = async () => {
    if (saving.current || !canConfigure) return;
    saving.current = true;
    try {
      try {
        await form.validateFields(['baseUrl', 'apiKey']);
      } catch {
        return;
      }
      setDiscovering(true);
      setError('');
      setDiscoveryNotice('');
      setDiscoveryFailed(false);
      setDiscoveredModels([]);
      const values = form.getFieldsValue(true);
      const providerId = await saveModelSetupConnection(values, progress);
      if (!mounted.current) return;
      const result = await selfMaasProvidersApi.discoverModels(providerId, values.protocol);
      if (!mounted.current) return;
      const models = [
        ...new Map(
          result.data.filter((model) => model.id.trim()).map((model) => [model.id, model])
        ).values()
      ];
      setDiscoveredModels(models);
      setDiscoveryNotice(
        !models.length
          ? '服务未返回模型列表，可手动输入模型名称。'
          : result.pagination?.hasMore || result.pagination?.truncated
            ? '已加载部分模型，可搜索或手动输入完整名称。'
            : ''
      );
      if (models.length) {
        setModelOptionsOpen(true);
      }
    } catch {
      if (mounted.current) {
        setDiscoveryFailed(true);
        setDiscoveryNotice(
          '模型列表加载失败，请检查地址、密钥与接口格式后重试；不支持模型列表的服务可手动输入模型名称。'
        );
      }
    } finally {
      saving.current = false;
      if (mounted.current) setDiscovering(false);
    }
  };
  const submit = async (values: ModelSetupValues) => {
    if (saving.current || !canConfigure) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await saveModelSetup(values, progress, setStage, () => mounted.current);
      if (!mounted.current) return;
      form.setFieldValue('apiKey', '');
      setComplete(true);
      onBusyChange?.(false);
      onConnected?.();
      void qc.invalidateQueries({ queryKey: ['self'] });
      void qc.invalidateQueries({ queryKey: ['account'] });
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof SetupConnectionError
            ? cause.message
            : '配置未完成，请检查连接信息后重试。已保存的连接会在重试时复用。'
        );
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const content = complete ? (
    <div className="model-setup-done">
      <p role="status">{interfaceCopy('模型已验证，并设为你的默认模型。')}</p>
      <Button type="text" onClick={onClose}>
        {interfaceCopy('开始使用')}
      </Button>
    </div>
  ) : (
    <Form
      form={form}
      layout="vertical"
      requiredMark={false}
      onFinish={submit}
      disabled={working || !canConfigure}
      onValuesChange={(changed) => {
        if ('baseUrl' in changed || 'apiKey' in changed) clearDiscovery();
        else if ('upstreamModelId' in changed) setError('');
      }}
      initialValues={{
        name: initialProvider?.name ?? '',
        baseUrl: initialProvider?.baseUrl ?? '',
        apiKey: '',
        protocol: 'openai.chat',
        upstreamModelId: ''
      }}
      className="model-setup-form"
    >
      {!initialProvider && !!providers.data?.data.filter((p) => p.status === 'active').length && (
        <Form.Item label={interfaceCopy('连接方式')}>
          <Select
            value={selectedProvider ?? 'new'}
            aria-label={interfaceCopy('连接方式')}
            disabled={working || !canConfigure || Boolean(progress.providerId)}
            options={[
              { value: 'new', label: interfaceCopy('添加新连接') },
              ...providers
                .data!.data.filter((p) => p.status === 'active')
                .map((p) => ({ value: p.id, label: p.name }))
            ]}
            onChange={(id) => {
              const provider = providers.data?.data.find((p) => p.id === id);
              setSelectedProvider(provider?.id);
              progress.providerId = provider?.id;
              clearDiscovery();
              form.setFieldsValue({
                name: provider?.name ?? '',
                baseUrl: provider?.baseUrl ?? '',
                apiKey: ''
              });
            }}
          />
        </Form.Item>
      )}
      <div className="model-setup-url-field">
        <Popover
          trigger="click"
          placement="bottomRight"
          content={
            <Select
              aria-label={interfaceCopy('接口格式')}
              value={protocol}
              disabled={working || !canConfigure}
              onChange={(value) => {
                form.setFieldValue('protocol', value);
                clearDiscovery();
              }}
              options={[
                { value: 'openai.chat', label: 'OpenAI 兼容' },
                { value: 'anthropic.messages', label: 'Anthropic Messages' }
              ]}
            />
          }
        >
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('选择接口格式')}
            icon={<SlidersHorizontal size={15} />}
          />
        </Popover>
        <Form.Item
          name="baseUrl"
          label={interfaceCopy('API 地址')}
          rules={[
            { required: true, message: '请填写 API 地址' },
            {
              validator: (_, value: string) => {
                if (!value?.trim()) return Promise.resolve();
                try {
                  const url = new URL(value.trim());
                  if (
                    ['http:', 'https:'].includes(url.protocol) &&
                    !url.username &&
                    !url.password &&
                    !url.search &&
                    !url.hash
                  )
                    return Promise.resolve();
                } catch {
                  /* Field error below. */
                }
                return Promise.reject(new Error('请填写 HTTP(S) 地址，不含密钥、查询参数或片段'));
              }
            }
          ]}
        >
          <Input
            size="large"
            aria-label={interfaceCopy('API 地址')}
            type="url"
            autoComplete="url"
            placeholder="https://api.example.com/v1"
          />
        </Form.Item>
      </div>
      <Form.Item
        name="apiKey"
        label="API Key"
        extra={
          selectedProvider || progress.providerId ? interfaceCopy('留空保留已有密钥。') : undefined
        }
        rules={[
          {
            required: !selectedProvider && !progress.providerId,
            whitespace: true,
            message: '请填写 API Key'
          }
        ]}
      >
        <Input.Password
          size="large"
          autoComplete="new-password"
          placeholder={interfaceCopy(
            selectedProvider || progress.providerId ? '保留已有密钥' : '粘贴 API Key'
          )}
        />
      </Form.Item>
      <Form.Item
        label={
          <span>
            {interfaceCopy('默认模型')}{' '}
            <span className="model-setup-optional">{interfaceCopy('选填')}</span>
          </span>
        }
        extra={
          <>
            <span>{interfaceCopy('加载时保存连接信息；也可直接输入模型名称。')}</span>
            {discoveryNotice && (
              <p
                className="model-setup-discovery-notice"
                role={discoveryFailed ? 'alert' : 'status'}
              >
                {interfaceCopy(discoveryNotice)}
              </p>
            )}
          </>
        }
      >
        <div className="model-setup-model-row">
          <Form.Item name="upstreamModelId" noStyle rules={[{ max: 256 }]}>
            <AutoComplete
              ref={modelInput}
              className="model-setup-model-select"
              open={modelOptionsOpen}
              onOpenChange={setModelOptionsOpen}
              options={[
                { value: '', label: interfaceCopy('自动选择可用模型') },
                ...discoveredModels.map((model) => ({
                  value: model.id,
                  label:
                    model.displayName && model.displayName !== model.id
                      ? `${model.displayName} · ${model.id}`
                      : model.id
                }))
              ]}
              filterOption={(input, option) =>
                String(option?.label ?? '')
                  .toLowerCase()
                  .includes(input.toLowerCase())
              }
            >
              <Input
                aria-label={interfaceCopy('默认模型（选填）')}
                size="large"
                placeholder={interfaceCopy('留空，自动选择可用模型')}
                autoComplete="off"
                suffix={<ChevronDown size={16} aria-hidden />}
              />
            </AutoComplete>
          </Form.Item>
          <Button
            htmlType="button"
            color="default"
            variant="outlined"
            size="large"
            icon={<RefreshCw size={16} />}
            loading={discovering}
            disabled={busy || !canConfigure}
            onClick={() => void loadModels()}
          >
            {interfaceCopy('加载模型')}
          </Button>
        </div>
      </Form.Item>
      <Form.Item name="protocol" hidden>
        <Input />
      </Form.Item>
      {error && (
        <Alert type="error" showIcon title={interfaceCopy('配置尚未完成')} description={error} />
      )}
      <div className="model-setup-actions">
        <PrimaryActionButton
          size="large"
          block
          htmlType="submit"
          loading={busy}
          disabled={discovering || !canConfigure}
        >
          {interfaceCopy(busy ? stage : '验证并开始使用')}
        </PrimaryActionButton>
      </div>
      <p className="model-setup-note">
        {interfaceCopy('验证成功后，绑定为你的默认模型；验证会产生少量用量。')}
      </p>
    </Form>
  );
  return embedded ? (
    content
  ) : (
    <Modal
      open
      title={interfaceCopy(initialProvider ? '添加模型' : '连接模型服务')}
      footer={null}
      overlaySize="standard"
      closable={!working}
      keyboard={!working}
      onCancel={working ? undefined : onClose}
      mask={{ closable: false }}
    >
      {content}
    </Modal>
  );
}
