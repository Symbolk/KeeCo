import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ChoiceCard } from '@keeco/components/basic/ChoiceCard';
import { SaveButton } from '@keeco/components/basic/Controls';
import {
  asrProviderFields,
  asrProviderKeys,
  fetchAsrPreference,
  updateAsrPreference,
  type AsrPreference,
  type AsrPreferenceMode,
  type AsrProviderKey
} from '@keeco/shared/api';
import { Button, Input, Select } from '@keeco/components/basic';
import { Globe, Radio } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readHostBridge } from '../../shared/host/hostBridge';
import './VoiceInputSettings.css';

const modes = [
  {
    value: 'browser',
    get label() {
      return interfaceCopy('浏览器识别');
    },
    get hint() {
      return interfaceCopy('无需填写密钥，支持情况取决于当前浏览器。');
    },
    icon: Globe
  },
  {
    value: 'stream',
    get label() {
      return interfaceCopy('流式识别');
    },
    get hint() {
      return interfaceCopy('使用语音服务实时转写，可配置自己的服务。');
    },
    icon: Radio
  }
] as const;

export function VoiceInputSettings({
  purpose = 'dictation',
  showIntro = true
}: {
  purpose?: 'dictation' | 'meeting';
  showIntro?: boolean;
}) {
  useInterfaceLanguage();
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
        if (asrProviderKeys.includes(preference.provider as AsrProviderKey)) {
          setProvider(preference.provider as AsrProviderKey);
        }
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
    if (saving || saved?.mode === mode) return;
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
          <p>{interfaceCopy('在输入框中点击麦克风，将语音转换为文字。')}</p>
        </header>
      ) : null}
      {error ? (
        <div className="voice-settings-error" role="alert">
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
        </div>
      ) : null}
      {loading ? (
        <p role="status">{interfaceCopy('正在读取语音设置…')}</p>
      ) : saved ? (
        <>
          {purpose !== 'meeting' ? (
            <section className="voice-settings-section" aria-labelledby={`${fieldId}-mode`}>
              <div className="voice-settings-heading">
                <h3 id={`${fieldId}-mode`}>{interfaceCopy('识别方式')}</h3>
                <span>{interfaceCopy('选择后自动保存')}</span>
              </div>
              <div
                className="voice-settings-modes"
                role="radiogroup"
                aria-label={interfaceCopy('识别方式')}
              >
                {modes.map(({ value, label, hint, icon: Icon }) => (
                  <ChoiceCard
                    key={value}
                    name="voice-recognition-mode"
                    value={value}
                    label={label}
                    description={
                      value === 'browser' && desktopHost
                        ? interfaceCopy('会议和桌面语音使用流式识别。')
                        : hint
                    }
                    checked={saved.mode === value}
                    disabled={saving || (desktopHost && value === 'browser')}
                    icon={<Icon size={21} />}
                    onChange={() => void selectMode(value)}
                  />
                ))}
              </div>
            </section>
          ) : null}
          {saved.mode === 'browser' && purpose !== 'meeting' ? (
            <p className="voice-settings-help">
              {desktopHost
                ? interfaceCopy(
                    '桌面应用不支持浏览器识别，请选择流式识别并配置语音服务。首次使用时，请允许 KeeCo 访问麦克风。'
                  )
                : interfaceCopy(
                    '首次使用时，请允许浏览器访问麦克风。如果当前浏览器不支持语音识别，可切换为流式识别。'
                  )}
            </p>
          ) : (
            <section className="voice-settings-section" aria-labelledby={`${fieldId}-service`}>
              <div className="voice-settings-heading">
                <h3 id={`${fieldId}-service`}>{interfaceCopy('个人语音服务')}</h3>
                <span className="voice-settings-status">
                  {saved.configured ? interfaceCopy('已配置') : interfaceCopy('未配置')}
                </span>
              </div>
              <p className="voice-settings-help">
                {saved.configured && saved.provider
                  ? interfaceCopy('当前使用：{{v0}}。个人配置优先用于语音输入。', {
                      v0: providerName(saved.provider)
                    })
                  : desktopHost
                    ? interfaceCopy(
                        '配置自己的语音服务即可使用。录音仅在你启动语音输入后发送到所选服务，密钥加密保存在本机。'
                      )
                    : interfaceCopy(
                        '配置自己的语音服务即可使用。未配置时，系统会尝试使用已授权的语音服务。'
                      )}
              </p>
              <form
                className="voice-settings-form"
                aria-label={interfaceCopy('个人语音服务')}
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveConfig();
                }}
              >
                <div className="voice-settings-field">
                  <label htmlFor={`${fieldId}-provider`}>{interfaceCopy('服务提供方')}</label>
                  <Select<AsrProviderKey>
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
                    options={asrProviderKeys.map((key) => ({
                      value: key,
                      label: providerName(key)
                    }))}
                  />
                </div>
                <div className="voice-settings-fields">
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
                      <div key={`${provider}-${field.name}`} className="voice-settings-field">
                        <label htmlFor={controlProps.id}>
                          {label}
                          <span>
                            {field.required ? interfaceCopy('必填') : interfaceCopy('选填')}
                            {field.secret && stored ? interfaceCopy(' · 已保存') : ''}
                          </span>
                        </label>
                        {field.secret ? (
                          <Input.Password {...controlProps} />
                        ) : (
                          <Input {...controlProps} />
                        )}
                      </div>
                    );
                  })}
                </div>
                <footer className="voice-settings-footer">
                  <p>{interfaceCopy('已保存的密钥留空可保留原值。更换服务后需重新填写。')}</p>
                  <SaveButton htmlType="submit" loading={saving} disabled={!complete || !dirty}>
                    {interfaceCopy('保存语音服务')}
                  </SaveButton>
                </footer>
              </form>
            </section>
          )}
        </>
      ) : null}
      <p className="voice-settings-notice" role="status">
        {notice}
      </p>
    </div>
  );
}
