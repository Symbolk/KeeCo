import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Alert, Collapse, Form, Input, Select, Switch } from '@keeco/components/basic';
import { useEffect, useState } from 'react';
import type {
  ModelParameterProfile,
  ModelProtocol,
  ModelProtocolCapability
} from '@keeco/shared/api';
import { MEDIA_INFERENCE_INTERFACES } from '@keeco/shared/domain';

const interfaces: Array<{
  protocol: ModelProtocol;
  label: string;
  options: Array<{ label: string; value: ModelProtocolCapability['webSearch'] }>;
}> = [
  {
    protocol: 'openai.responses',
    label: 'OpenAI Responses',
    options: [{ label: 'Web Search', value: 'web_search' }]
  },
  {
    protocol: 'anthropic.messages',
    label: 'Anthropic Messages',
    options: [{ label: 'Web Search（20250305）', value: 'web_search_20250305' }]
  },
  {
    protocol: 'gemini.generate_content',
    label: 'Gemini GenerateContent',
    options: [{ label: 'Google Search', value: 'google_search' }]
  },
  {
    protocol: 'openai.chat',
    get label() {
      return interfaceCopy('OpenAI Chat 兼容接口');
    },
    options: [
      { label: 'web_search_options', value: 'web_search_options' },
      {
        get label() {
          return interfaceCopy('enable_search（通义兼容）');
        },
        value: 'enable_search'
      },
      { label: 'Web Search Tool（GLM）', value: 'web_search_tool' }
    ]
  }
];

const parameterProtocols: Array<{ protocol: ModelProtocol; label: string }> = [
  {
    protocol: 'openai.chat',
    get label() {
      return interfaceCopy('OpenAI Chat 兼容接口');
    }
  },
  { protocol: 'openai.responses', label: 'OpenAI Responses' },
  { protocol: 'anthropic.messages', label: 'Anthropic Messages' },
  { protocol: 'gemini.generate_content', label: 'Gemini GenerateContent' },
  { protocol: 'ark.chat', label: 'Ark Chat Completions' }
];

function ModelParameterProfileEditor({
  value,
  onChange
}: {
  value?: ModelParameterProfile | null;
  onChange?: (value?: ModelParameterProfile | null) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [draft, setDraft] = useState(() => (value ? JSON.stringify(value, null, 2) : ''));

  useEffect(() => {
    if (value === null) return;
    setDraft(value ? JSON.stringify(value, null, 2) : '');
  }, [value]);

  return (
    <Input.TextArea
      aria-label={interfaceCopy('模型参数 DSL')}
      value={draft}
      rows={12}
      spellCheck={false}
      placeholder={'{\n  "revision": "model-parameters.v1",\n  "controls": []\n}'}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (!next.trim()) {
          onChange?.(undefined);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(next);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            onChange?.(null);
            return;
          }
          onChange?.(parsed as ModelParameterProfile);
        } catch {
          onChange?.(null);
        }
      }}
    />
  );
}

export function ModelNativeCapabilitiesFields() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <>
      <Alert
        type="info"
        showIcon
        title={interfaceCopy('模型原生能力')}
        description={interfaceCopy(
          '根据模型官方接口声明原生能力，所有绑定此资产的租户模型共同继承。租户控制是否启用，渠道负责协议接入；实际搜索以服务端回执为准。'
        )}
      />
      {MEDIA_INFERENCE_INTERFACES.map(({ protocol, label }) => (
        <Form.Item
          key={protocol}
          name={['protocolCapabilities', protocol, 'nonStreaming']}
          label={label + interfaceCopy('原生接口')}
          valuePropName="checked"
        >
          <Switch />
        </Form.Item>
      ))}
      {interfaces.map(({ protocol, label, options }) => (
        <Form.Item
          key={protocol}
          name={['protocolCapabilities', protocol, 'webSearch']}
          label={interfaceCopy('{{v0}} · 联网搜索', { v0: label })}
        >
          <Select
            placeholder={interfaceCopy('未声明')}
            options={[{ label: interfaceCopy('未声明'), value: '' }, ...options]}
          />
        </Form.Item>
      ))}
      <Collapse
        size="small"
        items={[
          {
            key: 'model-parameter-profiles',
            label: interfaceCopy('模型参数 DSL'),
            children: (
              <>
                <Alert
                  type="info"
                  showIcon
                  description={interfaceCopy(
                    '控件定义、默认值、选项与协议参数绑定都由 ModelHub 管理。前端只渲染控件，Gateway 在最终路由确定后执行 body/header/query 映射。'
                  )}
                />
                {parameterProtocols.map(({ protocol, label }) => (
                  <Form.Item
                    key={protocol}
                    name={['protocolCapabilities', protocol, 'parameterProfile']}
                    label={interfaceCopy('{{v0}} · 参数 Profile', { v0: label })}
                    rules={[
                      {
                        validator: (_, profile) =>
                          profile === null
                            ? Promise.reject(new Error('请输入合法的 JSON 对象'))
                            : Promise.resolve()
                      }
                    ]}
                  >
                    <ModelParameterProfileEditor />
                  </Form.Item>
                ))}
              </>
            )
          }
        ]}
      />
    </>
  );
}

export function modelWebSearchSummary(
  capabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>
) {
  return (
    interfaces
      .filter(({ protocol }) => Boolean(capabilities?.[protocol]?.webSearch))
      .map(({ protocol, label }) => `${label} · ${capabilities?.[protocol]?.webSearch}`)
      .join('；') || '资产未声明'
  );
}
