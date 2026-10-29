import { useEffect, useRef, useState } from 'react';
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
import { SlidersHorizontal, ChevronDown } from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { selfMaasProvidersApi, type SelfMaasProviderView } from '@keeco/shared/api';
import { createClientCorrelationToken } from '@keeco/shared/api/idempotency';
import {
  saveModelSetup,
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
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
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
      disabled={busy || !canConfigure}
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
            disabled={busy || !canConfigure || Boolean(progress.providerId)}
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
              disabled={busy || !canConfigure}
              onChange={(value) => form.setFieldValue('protocol', value)}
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
        extra={selectedProvider ? interfaceCopy('留空保留已有密钥。') : undefined}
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
          placeholder={interfaceCopy(selectedProvider ? '保留已有密钥' : '粘贴 API Key')}
        />
      </Form.Item>
      <Form.Item
        name="upstreamModelId"
        label={
          <span>
            {interfaceCopy('默认模型')}{' '}
            <span className="model-setup-optional">{interfaceCopy('选填')}</span>
          </span>
        }
        extra={interfaceCopy('也可输入模型名称')}
        rules={[{ max: 256 }]}
      >
        <AutoComplete options={[{ value: '', label: interfaceCopy('自动选择可用模型') }]}>
          <Input
            aria-label={interfaceCopy('默认模型（选填）')}
            size="large"
            placeholder={interfaceCopy('留空，自动选择可用模型')}
            autoComplete="off"
            suffix={<ChevronDown size={16} aria-hidden />}
          />
        </AutoComplete>
      </Form.Item>
      <Form.Item name="protocol" hidden>
        <Input />
      </Form.Item>
      {error && (
        <Alert type="error" showIcon title={interfaceCopy('配置尚未完成')} description={error} />
      )}
      <div className="model-setup-actions">
        <PrimaryActionButton size="large" block htmlType="submit" loading={busy}>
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
      closable={!busy}
      keyboard={!busy}
      onCancel={busy ? undefined : onClose}
      mask={{ closable: false }}
    >
      {content}
    </Modal>
  );
}
