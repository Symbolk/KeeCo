import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Select,
  Switch,
  Tag,
  Typography
} from '@keeco/components/basic';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  asrProviderFields,
  asrProviderKeys,
  type AsrProviderKey,
  type AsrSettings,
  type UpdateAsrSettingsRequest
} from '@keeco/shared/api';
import { useAsrSettings, useUpdateAsrSettings } from '@keeco/shared/hooks';
import { QueryState } from '@keeco/components/basic';

const { Text } = Typography;

export function AsrPanel({
  tenantId,
  canManage,
  tenantName = ''
}: {
  tenantId: string;
  canManage: boolean;
  tenantName?: string;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const query = useAsrSettings(tenantId);
  const update = useUpdateAsrSettings(tenantId);

  const denied = query.error?.status === 401 || query.error?.status === 403;
  return (
    <QueryState
      isLoading={query.isLoading}
      error={query.data && !denied ? null : query.error}
      errorMessage={denied ? '无权读取企业语音配置' : undefined}
      data={query.data}
      isEmpty={() => false}
      onRetry={() => query.refetch()}
      emptyDescription={t('settings.asr.title')}
    >
      {(settings) => (
        <div className="settings-stack">
          {query.error && (
            <Alert
              type="error"
              showIcon
              title="重新读取配置失败"
              action={<Button onClick={() => void query.refetch()}>重试</Button>}
            />
          )}
          {!canManage && <Alert type="warning" showIcon title={t('settings.readOnlyWarning')} />}
          <AsrSettingsForm
            onReload={async () => !(await query.refetch()).error}
            settings={settings}
            canManage={canManage}
            tenantName={tenantName}
            pending={update.isPending}
            onSave={async (body) => {
              await update.mutateAsync(body);
              message.success(t('settings.asr.saved'));
            }}
          />
        </div>
      )}
    </QueryState>
  );
}

function AsrSettingsForm({
  settings,
  onReload,
  canManage,
  tenantName,
  pending,
  onSave
}: {
  onReload: () => Promise<boolean>;
  settings: AsrSettings;
  canManage: boolean;
  tenantName: string;
  pending: boolean;
  onSave: (body: UpdateAsrSettingsRequest) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [draft, setDraft] = useState<{
    provider: AsrSettings['provider'];
    enabled: boolean;
    configs: Partial<Record<AsrProviderKey, Record<string, string>>>;
    baseline: AsrSettings;
  } | null>(null);
  const [error, setError] = useState('');
  const [verifyResult, setVerifyResult] = useState(false);
  const { provider, enabled } = draft ?? settings;
  const config = (provider && draft?.configs[provider]) || {};
  const baseline = draft?.baseline ?? settings;
  const changeDraft = (
    nextProvider: AsrSettings['provider'],
    nextEnabled: boolean,
    values?: Record<string, string>
  ) => {
    setDraft({
      provider: nextProvider,
      enabled: nextEnabled,
      baseline,
      configs:
        values && nextProvider
          ? { ...draft?.configs, [nextProvider]: values }
          : (draft?.configs ?? {})
    });
  };
  const fields = provider ? asrProviderFields[provider] : [];
  const providerChanged = provider !== settings.provider && Boolean(settings.provider);
  const savedValue = (name: string) => {
    if (provider !== settings.provider) return '';
    const value = settings.providerConfig[name];
    return typeof value === 'string' ? value : value?.configured ? `••••${value.last4 ?? ''}` : '';
  };
  const providerValue = (name: string) => config[name] ?? '';
  const changes = fields.filter(
    (field) =>
      config[field.name] !== undefined &&
      config[field.name]!.trim() !== (field.secret ? '' : savedValue(field.name))
  );
  const isDirty =
    enabled !== settings.enabled || provider !== settings.provider || changes.length > 0;
  const handleReset = () => {
    setVerifyResult(false);
    setDraft(null);
    setError('');
  };
  async function handleSave() {
    if (!provider || pending || !canManage || verifyResult) return;
    const missing = fields.filter(
      (field) =>
        field.required &&
        !(field.secret
          ? providerValue(field.name).trim() || savedValue(field.name)
          : (config[field.name] ?? savedValue(field.name)).trim())
    );
    if (missing.length) {
      message.warning(
        `${t('settings.asr.fieldRequired')}：${missing.map((field) => t(`settings.asr.providers.${provider}.fields.${field.name}`)).join('、')}`
      );
      return;
    }
    setError('');
    try {
      await onSave({
        enabled,
        provider,
        providerConfig: Object.fromEntries(
          changes.map((field) => [field.name, config[field.name]!.trim()])
        )
      });
      handleReset();
    } catch (failure) {
      if (failure instanceof Error && 'status' in failure && failure.status === 0) {
        setVerifyResult(true);
        setError('连接中断，暂不能确定是否已保存。请重新读取配置后核对。');
      } else setError(failure instanceof Error ? failure.message : t('settings.asr.saveFailed'));
    }
  }
  // 判断是否有非密钥的正文字段已保存（用于 "配置已保存" 状态）
  const hasSavedConfig =
    Boolean(settings.provider) &&
    fields.some((f) => {
      const v = settings.providerConfig?.[f.name];
      if (typeof v === 'string') return v.length > 0;
      if (v && typeof v === 'object' && 'configured' in v) return v.configured;
      return false;
    });

  const enableLabel = () => {
    if (isDirty) {
      return enabled ? '启用 · 待保存' : '停用 · 待保存';
    }
    return enabled ? '已启用' : '已停用';
  };

  return (
    <section className="asr-panel">
      <header className="asr-heading">
        <h2>企业流式识别</h2>
        <Text type="secondary" className="asr-scope">
          {tenantName && <span className="asr-enterprise-name">{tenantName} · 企业配置</span>}
          此处保存兼容服务凭据。成员录音使用其明确选择的模型或个人服务。
        </Text>
        <div className="asr-enabled">
          <span className="asr-enabled-label">启用状态</span>
          <Text type="secondary">{enableLabel()}</Text>
          <Switch
            aria-label={t('settings.asr.title')}
            checked={enabled}
            disabled={!canManage || pending}
            onChange={(next) => changeDraft(provider, next)}
          />
        </div>
      </header>
      <Form layout="vertical" disabled={!canManage || pending} className="settings-form asr-fields">
        <Form.Item required label={t('settings.asr.providerLabel')}>
          <Select<AsrProviderKey>
            aria-label={t('settings.asr.providerLabel')}
            value={provider || undefined}
            placeholder={t('settings.asr.providerLabel')}
            onChange={(value) => {
              changeDraft(value, enabled);
            }}
            options={asrProviderKeys.map((key) => ({
              value: key,
              label: t(`settings.asr.providers.${key}.name`)
            }))}
          />
        </Form.Item>
        {/* 切换供应商提示：切换后旧凭据不复用，需要重新填写 */}
        {providerChanged && (
          <Text type="warning" className="asr-description">
            更换供应商时需重新填写凭据。
          </Text>
        )}
        <div className={fields.length === 1 ? undefined : 'settings-field-grid'}>
          {fields.map((field) => {
            const label = t(`settings.asr.providers.${provider}.fields.${field.name}`);
            const saved = savedValue(field.name);
            const fieldHint =
              field.name === 'baseUrl' ? '填写 ws:// 或 wss:// 地址，不得包含用户名或密码。' : null;
            return (
              <Form.Item
                key={field.name}
                required={field.required === true}
                label={
                  <span>
                    {label}
                    {!field.required && field.name !== 'language' && (
                      <Text type="secondary" className="asr-label-detail">
                        （可选）
                      </Text>
                    )}
                    {field.secret ? (
                      <Tag className="asr-label-detail" color={saved ? 'success' : 'default'}>
                        {saved
                          ? t('settings.asr.secretConfigured')
                          : t('settings.asr.secretMissing')}
                      </Tag>
                    ) : null}
                  </span>
                }
              >
                {field.secret ? (
                  <>
                    <Input.Password
                      aria-label={label}
                      autoComplete="new-password"
                      value={providerValue(field.name)}
                      placeholder={saved || field.placeholder || label}
                      onChange={(event) =>
                        changeDraft(provider, enabled, {
                          ...config,
                          [field.name]: event.target.value
                        })
                      }
                    />
                    <Text type="secondary" className="asr-field-hint">
                      仅填写新密钥时替换，已保存密钥不回显。
                    </Text>
                  </>
                ) : (
                  <>
                    <Input
                      aria-label={label}
                      value={config[field.name] ?? saved}
                      placeholder={field.placeholder}
                      onChange={(event) =>
                        changeDraft(provider, enabled, {
                          ...config,
                          [field.name]: event.target.value
                        })
                      }
                    />
                    {fieldHint && (
                      <Text type="secondary" className="asr-field-hint">
                        {fieldHint}
                      </Text>
                    )}
                  </>
                )}
              </Form.Item>
            );
          })}
        </div>
        {/* 可选字段统一说明 */}
        {fields.some((field) => !field.required) && (
          <Text type="secondary" className="asr-description">
            清空模型或语言会移除已保存的对应参数。
          </Text>
        )}
        {/* 配置已保存、实际识别尚未验证 */}
        {hasSavedConfig && !providerChanged && (
          <div className="asr-verification">
            <Text type="secondary">实际识别尚未验证。</Text>
          </div>
        )}
        {/* 底部操作栏 */}
        {baseline !== settings &&
          isDirty &&
          JSON.stringify(baseline) !== JSON.stringify(settings) && (
            <Alert
              type="info"
              title="后台配置已更新，当前草稿已保留"
              action={<Button onClick={handleReset}>载入当前配置</Button>}
            />
          )}
        {error && (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              verifyResult && (
                <Button
                  onClick={async () => {
                    if (await onReload()) {
                      setVerifyResult(false);
                      setError('已重新读取，请核对当前配置后再决定是否保存。');
                    }
                  }}
                >
                  重新读取配置
                </Button>
              )
            }
          />
        )}
      </Form>
      <footer className="asr-footer">
        {isDirty && (
          <Text type="secondary">
            {provider !== settings.provider && settings.provider
              ? '供应商有未保存修改'
              : enabled !== settings.enabled
                ? '启用状态有未保存修改'
                : '有未保存修改'}
          </Text>
        )}
        {!isDirty && <Text type="secondary">没有未保存的修改</Text>}
        <div className="asr-footer-actions">
          <Button htmlType="button" disabled={!isDirty || pending} onClick={handleReset}>
            撤销修改
          </Button>
          <Button
            type="primary"
            loading={pending}
            disabled={!isDirty || !provider || !canManage || verifyResult}
            onClick={handleSave}
          >
            {t('settings.asr.save')}
          </Button>
        </div>
      </footer>
    </section>
  );
}
