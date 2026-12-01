import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Switch,
  Typography
} from '@keeco/components/basic';
import { SaveButton } from '@keeco/components/basic/Controls';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  PluginConfigurationSchemaProperty,
  PluginConfigurationView
} from '../../../shared/api/pluginConfigurationTypes';
import './PluginConfigurationForm.css';

const { Paragraph } = Typography;

export interface PluginConfigurationFormProps {
  configuration: PluginConfigurationView;
  scope: 'tenant' | 'self';
  pending?: boolean;
  scopeLabel?: string;
  configurationHint?: string;
  statusLabel?: string;
  lifecycleActions?: boolean;
  onValidate: (values: Record<string, unknown>) => Promise<unknown>;
  onSave: (values: Record<string, unknown>) => Promise<unknown>;
  onDisable: () => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}

export function PluginConfigurationForm({
  configuration,
  scope,
  pending = false,
  scopeLabel,
  configurationHint,
  statusLabel,
  lifecycleActions = true,
  onValidate,
  onSave,
  onDisable,
  onDelete
}: PluginConfigurationFormProps) {
  useInterfaceLanguage();
  const [form] = Form.useForm<Record<string, unknown>>();
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  }>();
  const [saved, setSaved] = useState(0);
  const changedFields = useRef(new Set<string>());
  const [clearedFields, setClearedFields] = useState(new Set<string>());
  const initialValues = useMemo(
    () => ({ ...configuration.effective.values, ...configuration.configuration.values }),
    [configuration.effective.values, configuration.configuration.values]
  );
  useEffect(() => {
    if (changedFields.current.size > 0) return;
    form.resetFields();
    form.setFieldsValue(initialValues);
  }, [form, initialValues, saved]);
  const required = useMemo(
    () => new Set(configuration.schema.required ?? []),
    [configuration.schema.required]
  );

  async function changedValues() {
    const fields = await form.validateFields();
    return Object.fromEntries(
      [...changedFields.current].map((field) => [
        field,
        clearedFields.has(field) || fields[field] === undefined || fields[field] === ''
          ? null
          : fields[field]
      ])
    );
  }

  async function validate() {
    setFeedback(undefined);
    try {
      await onValidate(await changedValues());
      setFeedback({
        type: 'success',
        message: interfaceCopy('配置验证通过。')
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      setFeedback({
        type: 'error',
        message:
          error instanceof Error ? error.message : interfaceCopy('配置验证失败，请检查配置后重试。')
      });
    }
  }

  async function submit() {
    setFeedback(undefined);
    try {
      const result = await onSave(await changedValues());
      const outcome =
        result && typeof result === 'object' && 'applyOutcome' in result
          ? result.applyOutcome
          : undefined;
      changedFields.current.clear();
      setSaved((value) => value + 1);
      setClearedFields(new Set());
      setFeedback({
        type: outcome === 'pending' || outcome === 'restart-required' ? 'info' : 'success',
        message:
          outcome === 'pending'
            ? interfaceCopy('配置已保存，启用插件后生效。')
            : outcome === 'restart-required'
              ? interfaceCopy('配置已保存，需要重启；当前仍使用原配置。')
              : interfaceCopy('配置已保存。')
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      setFeedback({
        type: 'error',
        message:
          error instanceof Error ? error.message : interfaceCopy('配置操作失败，请稍后重试。')
      });
    }
  }

  async function lifecycle(action: 'disable' | 'delete') {
    setFeedback(undefined);
    try {
      const result = await (action === 'disable' ? onDisable() : onDelete());
      const outcome =
        result && typeof result === 'object' && 'applyOutcome' in result
          ? result.applyOutcome
          : undefined;
      changedFields.current.clear();
      setClearedFields(new Set());
      form.resetFields();
      setFeedback({
        type: outcome === 'pending' || outcome === 'restart-required' ? 'info' : 'success',
        message:
          outcome === 'pending'
            ? interfaceCopy('默认配置已保存，启用插件后生效。')
            : outcome === 'restart-required'
              ? interfaceCopy('默认配置已保存，需要重启后生效。')
              : action === 'disable'
                ? interfaceCopy('配置已停用。')
                : configuration.configurationScope === 'tenant'
                  ? interfaceCopy('已恢复插件默认配置。')
                  : interfaceCopy('当前配置已删除。')
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        message:
          error instanceof Error ? error.message : interfaceCopy('配置操作失败，请稍后重试。')
      });
      throw error;
    }
  }

  return (
    <section
      className="plugin-configuration-form"
      aria-label={
        scopeLabel ?? (scope === 'self' ? interfaceCopy('我的配置') : interfaceCopy('租户配置'))
      }
    >
      <div className="plugin-configuration-status" data-status={configuration.configuration.status}>
        <span>
          <i aria-hidden />
          {statusLabel ??
            (configuration.effective.source === 'none'
              ? configurationStatusLabel(configuration.configuration.status)
              : configurationSourceLabel(configuration.effective.source))}
        </span>
      </div>
      <Paragraph className="plugin-configuration-hint" type="secondary">
        {configurationHint ??
          (scope === 'self'
            ? interfaceCopy(
                '使用当前有效配置。修改后作为个人设置；清除个人设置可恢复租户默认值。密钥不会显示。'
              )
            : interfaceCopy('作为租户默认配置。保存后以实际生效状态为准，密钥不会显示。'))}
      </Paragraph>

      {feedback ? (
        <Alert
          type={feedback.type}
          showIcon
          title={feedback.message}
          style={{ marginBottom: 12 }}
        />
      ) : null}

      <Form
        form={form}
        layout="vertical"
        disabled={pending}
        onValuesChange={(changed) => {
          for (const field of Object.keys(changed)) changedFields.current.add(field);
          setClearedFields((previous) => {
            const next = new Set(previous);
            for (const field of Object.keys(changed)) next.delete(field);
            return next;
          });
        }}
      >
        <div className="plugin-configuration-fields">
          {Object.entries(configuration.schema.properties ?? {}).map(([field, property]) => {
            const configured = configuration.configuration.configuredFields.includes(field);
            const inherited = configuration.effective.inheritedFields.includes(field);
            const overridden = configuration.effective.overrideFields.includes(field);
            const alreadySatisfied = configured || inherited;
            const secret =
              property.writeOnly ||
              configuration.bindings.some(
                (binding) => binding.field === field && binding.target === 'connection'
              );
            return (
              <Form.Item
                key={field}
                className={
                  property.type === 'integer' || property.type === 'number'
                    ? 'is-compact'
                    : 'is-wide'
                }
                name={field}
                label={
                  <Space size={6} wrap>
                    <span>{property.title || field}</span>
                    {overridden ? (
                      <span className="plugin-configuration-field-note">
                        {interfaceCopy('个人覆盖')}
                      </span>
                    ) : null}
                    {inherited ? (
                      <span className="plugin-configuration-field-note">
                        {interfaceCopy('继承租户')}
                      </span>
                    ) : null}
                    {configured && !overridden ? (
                      <span className="plugin-configuration-field-note">
                        {interfaceCopy('已保存')}
                      </span>
                    ) : null}
                    {configured && configuration.valuesAvailable ? (
                      <Button
                        type="link"
                        size="small"
                        onClick={() => {
                          changedFields.current.add(field);
                          const next = new Set(clearedFields);
                          if (next.has(field)) {
                            next.delete(field);
                            changedFields.current.delete(field);
                            form.setFieldValue(field, initialValues[field]);
                          } else {
                            next.add(field);
                            form.setFieldValue(field, undefined);
                          }
                          setClearedFields(next);
                        }}
                      >
                        {clearedFields.has(field)
                          ? interfaceCopy('撤销清除')
                          : scope === 'self'
                            ? interfaceCopy('恢复默认')
                            : interfaceCopy('清除')}
                      </Button>
                    ) : null}
                  </Space>
                }
                extra={property.description}
                valuePropName={property.type === 'boolean' ? 'checked' : 'value'}
                rules={configurationFieldRules(property, required.has(field), alreadySatisfied)}
              >
                {configurationFieldControl(
                  { ...property, writeOnly: secret },
                  configured,
                  inherited
                )}
              </Form.Item>
            );
          })}
        </div>

        <div className="plugin-configuration-actions">
          <div className="plugin-configuration-lifecycle">
            {lifecycleActions && configuration.configuration.present ? (
              <>
                <Popconfirm
                  title={interfaceCopy('停用当前配置？')}
                  description={
                    configuration.configurationScope === 'tenant'
                      ? interfaceCopy('插件将停止接收新调用，进行中的调用按运行时规则排空。')
                      : scope === 'self'
                        ? interfaceCopy('停用后将恢复租户配置。')
                        : interfaceCopy('停用后租户默认值不再生效。')
                  }
                  okText={interfaceCopy('停用')}
                  cancelText={interfaceCopy('取消')}
                  onConfirm={() => lifecycle('disable')}
                >
                  <Button danger variant="outlined" size="small">
                    {interfaceCopy('停用')}
                  </Button>
                </Popconfirm>
                <Popconfirm
                  title={
                    configuration.configurationScope === 'tenant'
                      ? interfaceCopy('恢复插件默认配置？')
                      : interfaceCopy('删除当前配置？')
                  }
                  description={
                    configuration.configurationScope === 'tenant'
                      ? interfaceCopy('恢复包的默认配置，历史记录仍保留。')
                      : interfaceCopy('只删除当前作用域的配置，不会删除插件。')
                  }
                  okText={
                    configuration.configurationScope === 'tenant'
                      ? interfaceCopy('恢复默认')
                      : interfaceCopy('删除')
                  }
                  cancelText={interfaceCopy('取消')}
                  onConfirm={() => lifecycle('delete')}
                >
                  <Button variant="outlined" size="small" danger>
                    {configuration.configurationScope === 'tenant'
                      ? interfaceCopy('恢复默认')
                      : interfaceCopy('删除')}
                  </Button>
                </Popconfirm>
              </>
            ) : null}
          </div>
          <Space>
            <Button variant="outlined" onClick={() => void validate()} loading={pending}>
              {interfaceCopy('验证配置')}
            </Button>
            <SaveButton variant="solid" onClick={() => void submit()} loading={pending}>
              {interfaceCopy('保存配置')}
            </SaveButton>
          </Space>
        </div>
      </Form>
    </section>
  );
}

function configurationFieldControl(
  property: PluginConfigurationSchemaProperty,
  configured: boolean,
  inherited: boolean
) {
  const placeholder = configured
    ? interfaceCopy('已保存；输入新值以替换')
    : inherited
      ? interfaceCopy('留空继续继承租户配置')
      : property.default !== undefined
        ? interfaceCopy('默认值：{{v0}}', { v0: String(property.default) })
        : undefined;
  if (property.format === 'multiline')
    return (
      <Input.TextArea
        autoSize={{ minRows: 8, maxRows: 24 }}
        spellCheck={false}
        aria-label={property.title}
      />
    );
  if (property.enum?.length) {
    return (
      <Select
        aria-label={property.title}
        allowClear
        placeholder={placeholder}
        options={property.enum.map((value) => ({ label: String(value), value }))}
      />
    );
  }
  if (property.type === 'boolean') return <Switch aria-label={property.title} />;
  if (property.type === 'integer' || property.type === 'number') {
    return (
      <InputNumber
        aria-label={property.title}
        style={{ width: '100%' }}
        min={property.minimum}
        max={property.maximum}
        precision={property.type === 'integer' ? 0 : undefined}
        placeholder={placeholder}
      />
    );
  }
  if (property.writeOnly) {
    return (
      <Input.Password
        aria-label={property.title}
        autoComplete="new-password"
        placeholder={placeholder}
      />
    );
  }
  return <Input aria-label={property.title} autoComplete="off" placeholder={placeholder} />;
}

function configurationFieldRules(
  property: PluginConfigurationSchemaProperty,
  required: boolean,
  alreadySatisfied: boolean
) {
  return [
    {
      validator: async (_: unknown, value: unknown) => {
        if (
          (value === undefined || value === null || value === '') &&
          required &&
          !alreadySatisfied
        ) {
          throw new Error(interfaceCopy('此配置项为必填项'));
        }
        if (typeof value === 'string') {
          if (property.minLength !== undefined && value.length < property.minLength) {
            throw new Error(interfaceCopy('至少输入 {{v0}} 个字符', { v0: property.minLength }));
          }
          if (property.maxLength !== undefined && value.length > property.maxLength) {
            throw new Error(interfaceCopy('最多输入 {{v0}} 个字符', { v0: property.maxLength }));
          }
          if (property.format === 'uri' && value && !/^https?:\/\//i.test(value)) {
            throw new Error(interfaceCopy('请输入有效的 HTTP(S) 地址'));
          }
        }
      }
    }
  ];
}

function configurationSourceLabel(source: PluginConfigurationView['effective']['source']) {
  return {
    none: interfaceCopy('未配置'),
    tenant: interfaceCopy('使用租户配置'),
    user: interfaceCopy('使用个人配置'),
    mixed: interfaceCopy('混合配置')
  }[source];
}

function configurationStatusLabel(status: PluginConfigurationView['configuration']['status']) {
  return {
    unconfigured: interfaceCopy('当前作用域未配置'),
    checking: interfaceCopy('校验中'),
    active: interfaceCopy('已生效'),
    invalid: interfaceCopy('配置无效'),
    disabled: interfaceCopy('已停用')
  }[status];
}
