import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useCommunityModelHub } from '@keeco/shared/hooks/useCommunityModelHub';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  AutoComplete,
  Button,
  Collapse,
  Form,
  Input,
  Modal,
  Select,
  Steps,
  Typography
} from '@keeco/components/basic';
import { Check, Globe, Plus, Sparkles } from 'lucide-react';
import { resolveModelProviderLogo } from '../../shared/brandLogos';
import { selfMaasProvidersApi } from '@keeco/shared/api';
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
  onBusyChange
}: {
  onClose: () => void;
  storageKey: string;
  embedded?: boolean;
  canConfigure?: boolean;
  onConnected?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const ConnectionSubmitButton = embedded ? SaveButton : PrimaryActionButton;
  const hub = useCommunityModelHub();
  const services: Array<{
    id: string;
    name: string;
    baseUrl: string;
    protocol: ModelSetupValues['protocol'];
    model: string;
  }> = [
    { id: 'custom', name: '自定义服务', baseUrl: '', protocol: 'openai.chat', model: '' },
    ...(hub.data?.catalog.providers ?? [])
      .filter((p) => ['openai_compatible', 'anthropic'].includes(p.kind))
      .map((p) => ({
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrls[0] ?? '',
        protocol: (p.kind === 'anthropic'
          ? 'anthropic.messages'
          : 'openai.chat') as ModelSetupValues['protocol'],
        model:
          hub.data?.catalog.models.find(
            (m) => m.vendor === p.id && m.defaultModelId && m.status === 'stable'
          )?.defaultModelId ?? ''
      }))
  ];
  const [form] = Form.useForm<ModelSetupValues>();
  const [serviceId, setServiceId] = useState('custom');
  const [selectedProvider, setSelectedProvider] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const [advanced, setAdvanced] = useState(true);
  const [showAllServices, setShowAllServices] = useState(false);
  const [progress] = useState<SetupProgress>(() => ({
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
      // Both the model picker and personal model management need the new catalog.
      void qc.invalidateQueries({ queryKey: ['self'] });
      void qc.invalidateQueries({ queryKey: ['account'] });
      void qc.invalidateQueries({ queryKey: ['modelSetup', storageKey] });
    } catch (cause) {
      if (!mounted.current) return;
      // Backend and upstream error bodies may contain provider details; only show our own copy.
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
  const selectService = (id: string) => {
    if (id === serviceId) return;
    const service = services.find((item) => item.id === id);
    if (!service) return;
    setServiceId(id);
    setAdvanced(id === 'custom');
    form.setFieldsValue({
      name: service.name,
      baseUrl: service.baseUrl,
      protocol: service.protocol,
      upstreamModelId: service.model,
      apiKey: ''
    });
    setError('');
  };
  const visibleServices = showAllServices
    ? services
    : services.filter((service, index) => index < 6 || service.id === serviceId);
  const modelOptions = (hub.data?.catalog.models ?? [])
    .filter((model) => model.vendor === serviceId && model.status !== 'deprecated')
    .flatMap((model) =>
      (model.modelIds?.length ? model.modelIds : [model.defaultModelId])
        .filter(Boolean)
        .map((id) => ({ value: id, label: `${model.displayName} · ${id}` }))
    );
  const content = (
    <>
      {!embedded && (
        <div className="model-setup-heading">
          <span className="model-setup-icon">
            <Sparkles size={24} />
          </span>
          <Typography.Text type="secondary">{interfaceCopy('开始使用 KeeCo')}</Typography.Text>
          <Typography.Title level={2}>
            {complete ? interfaceCopy('模型已准备好') : interfaceCopy('连接你的第一个模型')}
          </Typography.Title>
          <Typography.Paragraph type="secondary">
            {complete
              ? interfaceCopy('已保存为你的默认模型，可以开始对话和任务了。')
              : interfaceCopy('接入自己的模型服务，让 KeeCo 开始帮你处理工作。')}
          </Typography.Paragraph>
        </div>
      )}
      {!embedded && (
        <Steps
          size="small"
          current={complete ? 2 : busy ? 1 : 0}
          items={[
            { title: interfaceCopy('连接模型') },
            { title: interfaceCopy('测试与保存') },
            { title: interfaceCopy('开始使用') }
          ]}
        />
      )}
      {complete ? (
        <div className="model-setup-done">
          <Alert
            type="success"
            showIcon
            title={interfaceCopy('连接测试通过，默认模型已设置')}
            description={interfaceCopy('以后可以在「个人中心 → 模型接入」更换模型或添加连接。')}
          />
          <PrimaryActionButton size="large" block onClick={onClose}>
            {interfaceCopy('开始使用')}
          </PrimaryActionButton>
        </div>
      ) : (
        <Form
          form={form}
          layout="vertical"
          onFinish={submit}
          onFinishFailed={() => setAdvanced(true)}
          disabled={busy || !canConfigure}
          initialValues={{
            name: services[0].name,
            baseUrl: services[0].baseUrl,
            protocol: services[0].protocol,
            upstreamModelId: services[0].model
          }}
          className="model-setup-form"
        >
          {!!providers.data?.data.length && (
            <Form.Item label={interfaceCopy('连接方式')}>
              <Select
                aria-label={interfaceCopy('连接方式')}
                value={selectedProvider ?? 'new'}
                disabled={busy || !canConfigure || Boolean(progress.providerId)}
                options={[
                  { value: 'new', label: interfaceCopy('添加新连接') },
                  ...providers.data.data
                    .filter((p) => p.status === 'active')
                    .map((p) => ({
                      value: p.id,
                      label: interfaceCopy('使用已有连接 · {{v0}}', { v0: p.name })
                    }))
                ]}
                onChange={(id) => {
                  const provider = providers.data?.data.find((p) => p.id === id);
                  setSelectedProvider(provider?.id);
                  progress.providerId = provider?.id;
                  if (provider) {
                    setServiceId('custom');
                    setAdvanced(true);
                    form.setFieldsValue({
                      name: provider.name,
                      baseUrl: provider.baseUrl,
                      apiKey: ''
                    });
                  } else selectService('custom');
                }}
              />
            </Form.Item>
          )}
          {!selectedProvider && (
            <Form.Item label={interfaceCopy('模型服务')}>
              {hub.isError && (
                <Typography.Paragraph type="secondary" className="model-setup-note">
                  {interfaceCopy('暂时无法加载服务预设，仍可使用自定义服务。')}
                </Typography.Paragraph>
              )}
              <div className="model-setup-services">
                {visibleServices.map((service) => (
                  <ControlButton
                    htmlType="button"
                    key={service.id}
                    disabled={busy || !canConfigure}
                    className={`model-setup-provider ${serviceId === service.id ? 'is-selected' : ''}`}
                    aria-pressed={serviceId === service.id}
                    onClick={() => selectService(service.id)}
                  >
                    {service.id === 'custom' ? (
                      <Plus size={22} aria-hidden />
                    ) : resolveModelProviderLogo(service.id, service.name) ? (
                      <img src={resolveModelProviderLogo(service.id, service.name)!.src} alt="" />
                    ) : (
                      <Globe size={22} aria-hidden />
                    )}
                    <strong>{service.name}</strong>
                    <span>
                      {service.id === 'custom'
                        ? interfaceCopy('兼容服务或自定义地址')
                        : service.model
                          ? interfaceCopy('已预填地址与模型')
                          : interfaceCopy('已预填服务地址')}
                    </span>
                    {serviceId === service.id && (
                      <Check className="model-setup-provider-check" size={14} aria-hidden />
                    )}
                  </ControlButton>
                ))}
              </div>
              {services.length > 6 && (
                <Button
                  type="link"
                  size="small"
                  disabled={busy || !canConfigure}
                  onClick={() => setShowAllServices((value) => !value)}
                >
                  {showAllServices
                    ? interfaceCopy('收起服务列表')
                    : interfaceCopy('查看全部 {{v0}} 个服务', { v0: services.length - 1 })}
                </Button>
              )}
            </Form.Item>
          )}
          <Form.Item
            name="name"
            label={interfaceCopy('连接名称')}
            hidden={serviceId !== 'custom'}
            rules={[{ required: true, whitespace: true, max: 256 }]}
          >
            <Input placeholder={interfaceCopy('例如：我的模型服务')} />
          </Form.Item>
          <Form.Item
            name="apiKey"
            label="API Key"
            extra={
              selectedProvider ? '留空保留已有密钥。' : '密钥由服务端加密保存，不会保存在浏览器中。'
            }
            rules={[
              { required: !selectedProvider, whitespace: true, message: '请填写模型服务的 API Key' }
            ]}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={
                selectedProvider
                  ? interfaceCopy('保留已有密钥')
                  : interfaceCopy('粘贴模型服务提供的 API Key')
              }
            />
          </Form.Item>
          <Form.Item
            name="upstreamModelId"
            label={interfaceCopy('模型名称')}
            rules={[
              { required: true, whitespace: true, max: 256, message: '请填写服务商提供的模型名称' }
            ]}
          >
            <AutoComplete
              options={modelOptions}
              filterOption={(input, option) =>
                Boolean(option?.value.toLowerCase().includes(input.toLowerCase()))
              }
            >
              <Input placeholder={interfaceCopy('选择或填写服务商的模型 ID')} />
            </AutoComplete>
          </Form.Item>
          <Collapse
            ghost
            activeKey={advanced ? ['advanced'] : []}
            onChange={(keys) => setAdvanced(keys.includes('advanced'))}
            items={[
              {
                key: 'advanced',
                label: interfaceCopy('服务地址与接口格式'),
                forceRender: true,
                children: (
                  <>
                    <Form.Item
                      name="baseUrl"
                      label={interfaceCopy('服务地址')}
                      rules={[
                        { required: true, message: '请填写服务地址' },
                        {
                          validator: (_, value: string) => {
                            try {
                              const url = new URL(value);
                              if (
                                ['http:', 'https:'].includes(url.protocol) &&
                                !url.username &&
                                !url.password &&
                                !url.search &&
                                !url.hash
                              )
                                return Promise.resolve();
                            } catch {
                              /* Show form validation below. */
                            }
                            return Promise.reject(
                              new Error('请填写 HTTP(S) 地址，不含密钥、查询参数或片段')
                            );
                          }
                        }
                      ]}
                    >
                      <Input placeholder="https://your-provider.example/v1" autoComplete="off" />
                    </Form.Item>
                    <Form.Item name="protocol" label={interfaceCopy('接口格式')}>
                      <Select
                        options={[
                          { value: 'openai.chat', label: interfaceCopy('OpenAI 兼容') },
                          { value: 'anthropic.messages', label: 'Anthropic Messages' }
                        ]}
                      />
                    </Form.Item>
                  </>
                )
              }
            ]}
          />
          <Typography.Paragraph type="secondary" className="model-setup-note">
            {interfaceCopy('测试会向所选模型发送一条简短请求，可能产生少量用量。连接仅供你使用。')}
          </Typography.Paragraph>
          {error && (
            <Alert
              type="error"
              showIcon
              title={interfaceCopy('配置尚未完成')}
              description={error}
            />
          )}
          <div className="model-setup-actions">
            {!embedded && (
              <Button disabled={busy} onClick={onClose}>
                {interfaceCopy('稍后配置')}
              </Button>
            )}
            <ConnectionSubmitButton htmlType="submit" loading={busy}>
              {busy
                ? stage
                : embedded
                  ? interfaceCopy('测试并保存连接')
                  : interfaceCopy('测试并开始使用')}
            </ConnectionSubmitButton>
          </div>
          {!embedded && (
            <Typography.Paragraph type="secondary" className="model-setup-note">
              {interfaceCopy('稍后可从「个人中心 → 模型接入 → 配置引导」继续。')}
            </Typography.Paragraph>
          )}
        </Form>
      )}
    </>
  );
  return embedded ? (
    content
  ) : (
    <Modal
      open
      title={<span className="model-setup-accessible-title">{interfaceCopy('模型配置引导')}</span>}
      footer={null}
      overlaySize="standard"

      closable={false}
      keyboard={false}
      mask={{ closable: false }}
      className="model-setup-guide"
    >
      {content}
    </Modal>
  );
}
