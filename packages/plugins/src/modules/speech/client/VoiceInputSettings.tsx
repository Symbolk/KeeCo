import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { saveSpeechModel, subscribeSpeechModel } from '@keeco/shared/api/speechModelPreference';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { localizedAssetField } from '@keeco/contracts';
import { useSpeechModelPreferenceKey } from '@keeco/shared/hooks/useSpeechModelPreferenceKey';
import {
  fetchSpeechModels,
  speechModelSelections
} from '@keeco/plugins/speech/client/api/asrStream';
import { type SpeechModelChoice } from '@keeco/shared/api/types/asrStream';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import { SaveButton } from '@keeco/components/basic/Controls';
import { asrProviderFields, asrProviderKeys } from '@keeco/plugins/speech/client/api/asrSettings';
import {
  fetchAsrPreference,
  updateAsrPreference
} from '@keeco/plugins/speech/client/api/asrStream';
import { type AsrPreference, type AsrPreferenceMode } from '@keeco/shared/api/types/asrStream';
import { type AsrProviderKey } from '@keeco/shared/api/types/asrSettings';
import { Button, Input, Select } from '@keeco/components/basic';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readHostBridge } from '@keeco/shared/host/hostBridge';
import './VoiceInputSettings.css';

const modes = [
  {
    value: 'browser',
    get label() {
      return interfaceCopy('浏览器识别');
    },
    get hint() {
      return interfaceCopy('无需填写密钥，支持情况取决于当前浏览器。');
    }
  },
  {
    value: 'stream',
    get label() {
      return interfaceCopy('流式识别');
    },
    get hint() {
      return interfaceCopy('使用语音服务实时转写，可配置自己的服务。');
    }
  }
] as const;

function SpeechModelSetting({
  storageKey,
  value,
  onSelect
}: {
  storageKey: string;
  value: string;
  onSelect(value: string): void;
}) {
  const { i18n } = useTranslation();
  const [models, setModels] = useState<SpeechModelChoice[]>([]);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void (async () => {
      const selected = localStorage.getItem(storageKey) || '';
      onSelect(selected);
      const list = await fetchSpeechModels();
      if (active) setModels(list);
    })()
      .catch(() => {
        if (active) setError(interfaceCopy('无法读取转写模型，请重试。'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const refreshSelection = () => {
      try {
        onSelect(localStorage.getItem(storageKey) || '');
      } catch {
        setError(interfaceCopy('无法读取转写模型，请重试。'));
      }
    };
    const unsubscribe = subscribeSpeechModel(storageKey, refreshSelection);
    return () => {
      unsubscribe();
      active = false;
    };
  }, [storageKey, reload, onSelect]);
  const choices = speechModelSelections(models, value);
  return (
    <>
      <AppearanceRow title={interfaceCopy('转写模型')}>
        <Select
          {...appearanceSelectProps}
          aria-label={interfaceCopy('转写模型')}
          value={value}
          disabled={loading}
          options={[
            { value: '', label: interfaceCopy('个人语音服务') },
            ...(value && !choices.some((item) => item.value === value)
              ? [{ value, label: interfaceCopy('所选模型暂不可用'), disabled: true }]
              : []),
            ...choices.map((item) => ({
              value: item.value,
              label:
                localizedAssetField(item, 'name', i18n.language) +
                ' · ' +
                (item.designation
                  ? item.designation + ' · ' + interfaceCopy('企业指定')
                  : localizedAssetField(item, 'source', i18n.language))
            }))
          ]}
          onChange={(next: string) => {
            try {
              saveSpeechModel(storageKey, next);
              onSelect(next);
              setError('');
            } catch {
              setError(interfaceCopy('转写模型保存失败，请重试。'));
            }
          }}
        />
      </AppearanceRow>
      {error && (
        <StatusNotice as="div" tone="error" role="alert">
          {error}
          <Button type="text" onClick={() => setReload((n) => n + 1)}>
            {interfaceCopy('重试')}
          </Button>
        </StatusNotice>
      )}
    </>
  );
}

export function VoiceInputSettings({
  purpose = 'dictation',
  showIntro = true
}: {
  purpose?: 'dictation' | 'meeting';
  showIntro?: boolean;
}) {
  useInterfaceLanguage();
  const modelKey = useSpeechModelPreferenceKey();
  const [speechModel, setSpeechModel] = useState('');
  const nativeMobile = hasMobileNativeCarrier();
  const desktopHost = Boolean(readHostBridge());
  const { t } = useTranslation();
  const fieldId = useId();
  const [saved, setSaved] = useState<AsrPreference>();
  const [provider, setProvider] = useState<AsrProviderKey>('xfyun_rtasr');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchAsrPreference()
      .then((preference) => {
        if (cancelled) return;
        setSaved(preference);
        const available = preference.availableProviders ?? asrProviderKeys;
        const selected = available.includes(preference.provider as AsrProviderKey)
          ? (preference.provider as AsrProviderKey)
          : available[0];
        if (selected && asrProviderKeys.includes(selected)) setProvider(selected);
      })
      .catch(() => {
        if (!cancelled) setError(interfaceCopy('无法读取语音设置，请重试。'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const availableProviders = asrProviderKeys.filter(
    (key) => !saved?.availableProviders || saved.availableProviders.includes(key)
  );
  const browserUnavailable =
    desktopHost || Boolean(saved?.availableModes && !saved.availableModes.includes('browser'));
  const savedProviderAvailable =
    !saved?.provider || availableProviders.includes(saved.provider as AsrProviderKey);
  const savedConfig = saved?.provider === provider ? (saved.providerConfig ?? {}) : {};
  const fields = asrProviderFields[provider];
  const hasSavedValue = (name: string) => {
    const value = savedConfig[name];
    return typeof value === 'string' ? Boolean(value.trim()) : Boolean(value?.configured);
  };
  const fieldValue = (name: string) => {
    const value = savedConfig[name];
    return (draft[name] ?? (typeof value === 'string' ? value : '')).trim();
  };
  const complete = fields.every(
    (field) =>
      !field.required ||
      Boolean(fieldValue(field.name)) ||
      (field.secret && hasSavedValue(field.name))
  );
  const dirty =
    (purpose === 'meeting' && saved?.mode !== 'stream') ||
    provider !== saved?.provider ||
    fields.some((field) => {
      if (field.secret) return Boolean(draft[field.name]?.trim());
      return fieldValue(field.name) !== (savedConfig[field.name] ?? '');
    });
  const providerName = (key: string) => t(`settings.asr.providers.${key}.name`);

  async function selectMode(mode: AsrPreferenceMode) {
    if (
      saving ||
      saved?.mode === mode ||
      (saved?.availableModes && !saved.availableModes.includes(mode))
    )
      return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      setSaved(await updateAsrPreference({ mode }));
      setNotice(interfaceCopy('识别方式已保存'));
    } catch {
      setError(interfaceCopy('识别方式保存失败，请重试。'));
    } finally {
      setSaving(false);
    }
  }

  async function saveConfig() {
    if (!complete || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const preference = await updateAsrPreference({
        mode: 'stream',
        provider,
        providerConfig: Object.fromEntries(
          fields.map((field) => [field.name, fieldValue(field.name)]).filter(([, value]) => value)
        )
      });
      setSaved(preference);
      setDraft({});
      setNotice(interfaceCopy('个人语音服务已保存'));
    } catch {
      setError(interfaceCopy('语音服务保存失败，请检查配置后重试。'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="voice-settings" aria-busy={loading || saving}>
      {purpose === 'meeting' ? (
        <p className="voice-settings-help">
          {interfaceCopy(
            '语音服务负责实时转写，AI 整理使用会话模型。保存配置后，开始录音时验证连接。'
          )}
        </p>
      ) : showIntro ? (
        <header className="voice-settings-intro">
          <h3>{interfaceCopy('语音输入')}</h3>
        </header>
      ) : null}
      {error ? (
        <StatusNotice as="div" tone="error" className="voice-settings-error" role="alert">
          {error}
          {!saved ? (
            <Button
              type="text"
              onClick={() => {
                setError('');
                setLoading(true);
                setReload((value) => value + 1);
              }}
            >
              {interfaceCopy('重新加载')}
            </Button>
          ) : null}
        </StatusNotice>
      ) : null}
      {loading ? (
        <StatusNotice as="p" tone="loading" role="status">
          {interfaceCopy('正在读取语音设置…')}
        </StatusNotice>
      ) : saved ? (
        <>
          {modelKey && (saved.mode === 'stream' || purpose === 'meeting') && (
            <SpeechModelSetting
              key={modelKey}
              storageKey={modelKey}
              value={speechModel}
              onSelect={setSpeechModel}
            />
          )}
          {purpose !== 'meeting' && !(nativeMobile && modelKey) ? (
            <AppearanceRow
              title={interfaceCopy('识别方式')}
              description={
                desktopHost
                  ? interfaceCopy('会议和桌面语音使用流式识别。')
                  : modes.find((mode) => mode.value === saved.mode)?.hint
              }
            >
              <Select<AsrPreferenceMode>
                {...appearanceSelectProps}
                aria-label={interfaceCopy('识别方式')}
                value={saved.mode}
                disabled={saving}
                options={modes.map(({ value, label }) => ({
                  value,
                  label,
                  disabled:
                    (desktopHost && value === 'browser') ||
                    Boolean(saved.availableModes && !saved.availableModes.includes(value))
                }))}
                onChange={(value) => void selectMode(value)}
              />
            </AppearanceRow>
          ) : null}
          {saved.mode === 'browser' && purpose !== 'meeting' ? (
            <p className="voice-settings-help">
              {browserUnavailable
                ? interfaceCopy(
                    '此设备不支持浏览器识别，请选择流式识别并配置语音服务。首次使用时，请允许 KeeCo 访问麦克风。'
                  )
                : interfaceCopy(
                    '首次使用时，请允许浏览器访问麦克风。如果当前浏览器不支持语音识别，可切换为流式识别。'
                  )}
            </p>
          ) : modelKey && speechModel ? null : (
            <section className="voice-settings-section" aria-labelledby={`${fieldId}-service`}>
              <div className="voice-settings-heading">
                <strong id={`${fieldId}-service`}>{interfaceCopy('个人语音服务')}</strong>
                <StatusNotice
                  as="span"
                  tone={!savedProviderAvailable ? 'warning' : 'info'}
                  className="voice-settings-status"
                >
                  {!savedProviderAvailable
                    ? interfaceCopy('此设备不可用')
                    : saved.configured
                      ? interfaceCopy('已配置')
                      : interfaceCopy('未配置')}
                </StatusNotice>
              </div>
              <p className="voice-settings-help">
                {saved.configured && saved.provider
                  ? interfaceCopy('当前使用：{{v0}}。个人配置优先用于语音输入。', {
                      v0: providerName(saved.provider)
                    })
                  : desktopHost || nativeMobile
                    ? interfaceCopy('启动语音输入后，录音将发送到所选服务。密钥加密保存在本机。')
                    : interfaceCopy('未配置个人服务时，将尝试使用已授权的语音服务。')}
              </p>
              <form
                className="voice-settings-form"
                aria-label={interfaceCopy('个人语音服务')}
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveConfig();
                }}
              >
                <AppearanceRow title={interfaceCopy('服务提供方')}>
                  <Select<AsrProviderKey>
                    {...appearanceSelectProps}
                    id={`${fieldId}-provider`}
                    aria-label={interfaceCopy('服务提供方')}
                    value={provider}
                    disabled={saving}
                    getPopupContainer={() => document.body}
                    onChange={(value) => {
                      setProvider(value);
                      setDraft({});
                      setError('');
                      setNotice('');
                    }}
                    options={availableProviders.map((key) => ({
                      value: key,
                      label: providerName(key)
                    }))}
                  />
                </AppearanceRow>
                {fields.map((field) => {
                  const label = t(`settings.asr.providers.${provider}.fields.${field.name}`);
                  const value = savedConfig[field.name];
                  const stored = hasSavedValue(field.name);
                  const controlProps = {
                    id: `${fieldId}-${field.name}`,
                    'aria-label': label,
                    'aria-required': Boolean(field.required),
                    autoComplete: field.secret ? 'new-password' : 'off',
                    disabled: saving,
                    value:
                      draft[field.name] ??
                      (typeof value === 'string' && !field.secret ? value : ''),
                    placeholder:
                      field.secret && stored
                        ? interfaceCopy('留空保留已保存值')
                        : field.placeholder || interfaceCopy('输入 {{v0}}', { v0: label }),
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                      setDraft((current) => ({ ...current, [field.name]: event.target.value }));
                      setNotice('');
                    }
                  };
                  return (
                    <AppearanceRow
                      key={`${provider}-${field.name}`}
                      title={label}
                      description={
                        (field.required ? interfaceCopy('必填') : interfaceCopy('选填')) +
                        (field.secret && stored ? interfaceCopy(' · 已保存') : '')
                      }
                    >
                      {field.secret ? (
                        <Input.Password {...controlProps} />
                      ) : (
                        <Input {...controlProps} />
                      )}
                    </AppearanceRow>
                  );
                })}
                <footer className="voice-settings-footer">
                  <p>{interfaceCopy('已保存的密钥留空可保留原值。更换服务后需重新填写。')}</p>
                  <SaveButton
                    variant="solid"
                    htmlType="submit"
                    loading={saving}
                    disabled={!complete || !dirty}
                  >
                    {interfaceCopy('保存语音服务')}
                  </SaveButton>
                </footer>
              </form>
            </section>
          )}
        </>
      ) : null}
      <StatusNotice as="p" tone="info" className="voice-settings-notice" role="status">
        {notice}
      </StatusNotice>
    </div>
  );
}
