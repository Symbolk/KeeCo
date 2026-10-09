import { Button, Form, Input, Popconfirm, Select, message } from 'antd';
import {
  Bot,
  Check,
  ChevronRight,
  ExternalLink,
  House,
  Info,
  Link2,
  LogOut,
  Palette,
  Settings,
  Shield,
  ShieldCheck,
  Unlock,
  UserRound
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import { AccountWorkContexts } from '../../shared/auth/AccountWorkContexts';
import { languageOptions, type LanguageCode } from '@tlaic/shared/domain/i18n';
import {
  useCollaborationDefaultsQuery,
  useSelfExecutionModels,
  useUpdateCollaborationDefaults
} from '@tlaic/shared/hooks';
import {
  asrProviderFields,
  asrProviderKeys,
  asrSettingsApi,
  authApi,
  fetchAsrPreference,
  updateAsrPreference,
  type AsrConfigValue,
  type AsrPreferenceMode,
  type AsrProviderKey
} from '@tlaic/shared/api';
import { AdvancedSettings, AppearanceSettings, NameAvatar } from '@tlaic/shared/ui';
import DesktopStyleSettings, { styleNames } from '../desktop/DesktopStyleSettings';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { useMessageAppendMode } from '../../shared/systemAppearance/messageAppendMode';
import {
  useCollaborationDefaults,
  collaborationDefaultsFromWire,
  collaborationDefaultsToWire,
  collaborationThinkingLabels,
  readCollaborationDefaults,
  sameCollaborationDefaults,
  writeCollaborationDefaults,
  type CollaborationDefaults,
  type CollaborationPermissionMode,
  type CollaborationSpeedMode,
  type CollaborationThinkingMode
} from '../pages/collaborationDefaults';
import { useAppFrame } from './AppFrame';
import { useAppSitePreferences } from '../sitePreferences';
import ProfileChannelBindingsSection from '../pages/ProfileChannelBindingsSection';
import './CollaborationDefaultsSettings.css';

const permissionOptions: Array<{
  value: CollaborationPermissionMode;
  label: string;
  hint: string;
  icon: typeof Shield;
}> = [
  { value: 'always_ask', label: '请求批准', hint: '外部操作始终询问', icon: Shield },
  { value: 'on_demand', label: '帮我批准', hint: '仅对风险操作询问', icon: ShieldCheck },
  { value: 'full_access', label: '完全访问', hint: '不限制文件和网络', icon: Unlock }
];

const voiceModeOptions: Array<{
  value: AsrPreferenceMode;
  label: string;
  hint: string;
}> = [
  { value: 'browser', label: '浏览器识别', hint: '免费，直接在浏览器内完成' },
  { value: 'stream', label: '流式识别', hint: '更准，可使用管理员服务或自行配置' }
];
const thinkingOptions: CollaborationThinkingMode[] = ['low', 'standard', 'high'];
const speedOptions: Array<{ value: CollaborationSpeedMode; label: string }> = [
  { value: 'fast', label: '快速' },
  { value: 'balanced', label: '平衡' },
  { value: 'stable', label: '稳定' }
];
const settingsSelectPopup = {
  getPopupContainer: () => document.body,
  styles: { popup: { root: { zIndex: 1800 } } }
};

const settingsSectionIds = new Set([
  'overview',
  'appearance',
  'collaboration',
  'advanced',
  'channels',
  'account',
  'about'
]);

function sectionFromSearch(search: string): string {
  const requested = new URLSearchParams(search).get('section') ?? '';
  return settingsSectionIds.has(requested) ? requested : 'overview';
}

const appVersion = (import.meta.env.VITE_APP_VERSION ?? '').trim();

export function CollaborationDefaultsSettings({
  collapsed,
  onNavigate
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const location = useLocation();
  const active = location.pathname === '/settings';
  const returnTo = `${location.pathname}${location.search}`;

  return (
    <Link
      to="/settings"
      state={{ from: returnTo }}
      className={`app-app-sidebar-settings${active ? ' is-active' : ''}`}
      aria-label="设置"
      aria-current={active ? 'page' : undefined}
      onClick={onNavigate}
    >
      <Settings size={18} aria-hidden />
      {collapsed ? null : <span className="app-app-sidebar-settings-label">设置</span>}
    </Link>
  );
}

export function CollaborationDefaultsSettingsPage() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const settingsNavHost = useAppFrame()?.settingsNavHost;
  const { status, logout, user } = useAuth();
  const signedIn = status === 'authenticated';
  const [appendMode, setAppendMode] = useMessageAppendMode(user?.id);
  const { style: desktopStyle } = useDesktopStyle();
  const {
    themeMode,
    resolvedThemeMode,
    setThemeMode,
    themePackageId,
    setThemePackageId,
    customThemeColor,
    setCustomThemeColor,
    fontId,
    setFontId,
    fontSize,
    setFontSize
  } = useAppSitePreferences();
  const [section, setSection] = useState(() => sectionFromSearch(location.search));
  const [defaults, updateDefaults] = useCollaborationDefaults();
  const seeded = useRef(false);
  const localAtMount = useRef<CollaborationDefaults | null>(null);
  const remote = useCollaborationDefaultsQuery({ enabled: signedIn });
  const persistRemote = useUpdateCollaborationDefaults();
  const models = useSelfExecutionModels({ enabled: signedIn });
  const currentLanguage = languageOptions.some((option) => option.value === i18n.language)
    ? (i18n.language as LanguageCode)
    : 'zh-CN';

  useEffect(() => {
    localAtMount.current = readCollaborationDefaults();
  }, []);

  useEffect(() => {
    const next = sectionFromSearch(location.search);
    setSection((current) => (current === next ? current : next));
  }, [location.search]);

  useEffect(() => {
    if (!remote.data || seeded.current) return;
    seeded.current = true;
    // Only sync remote defaults onto a device that has not been customized
    // while the request was in flight; local edits always win over the reply.
    const current = readCollaborationDefaults();
    if (localAtMount.current && !sameCollaborationDefaults(current, localAtMount.current)) {
      return;
    }
    writeCollaborationDefaults(collaborationDefaultsFromWire(remote.data));
  }, [remote.data]);

  function persist(patch: Partial<CollaborationDefaults>) {
    const next = { ...defaults, ...patch };
    updateDefaults(patch);
    if (signedIn) persistRemote.mutate(collaborationDefaultsToWire(next));
  }

  const [voiceMode, setVoiceMode] = useState<AsrPreferenceMode>('browser');
  const [voiceProvider, setVoiceProvider] = useState<AsrProviderKey>('xfyun_rtasr');
  const [savedVoiceConfig, setSavedVoiceConfig] = useState<Record<string, AsrConfigValue>>({});
  const [voiceConfigDraft, setVoiceConfigDraft] = useState<Record<string, string>>({});
  const [voiceSaving, setVoiceSaving] = useState(false);
  const [tenantAsrEnabled, setTenantAsrEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    fetchAsrPreference()
      .then((preference) => {
        if (cancelled) return;
        setVoiceMode(preference.mode);
        if (
          preference.provider &&
          asrProviderKeys.includes(preference.provider as AsrProviderKey)
        ) {
          setVoiceProvider(preference.provider as AsrProviderKey);
        }
        setSavedVoiceConfig(preference.providerConfig ?? {});
      })
      .catch(() => undefined);
    asrSettingsApi
      .get()
      .then((settings) => {
        if (!cancelled) setTenantAsrEnabled(Boolean(settings.enabled));
      })
      .catch(() => {
        if (!cancelled) setTenantAsrEnabled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  function selectVoiceMode(mode: AsrPreferenceMode) {
    if (mode === voiceMode) return;
    setVoiceMode(mode);
    updateAsrPreference({ mode }).catch(() => undefined);
  }

  const asrProviderName = (key: AsrProviderKey) => t(`settings.asr.providers.${key}.name`);
  const asrProviderFieldName = (key: AsrProviderKey, field: string) =>
    t(`settings.asr.providers.${key}.fields.${field}`);

  async function saveVoiceConfig() {
    const providerConfig = Object.fromEntries(
      Object.entries(voiceConfigDraft)
        .map(([key, value]) => [key, value.trim()])
        .filter(([, value]) => Boolean(value))
    );
    setVoiceSaving(true);
    try {
      const preference = await updateAsrPreference({
        mode: 'stream',
        provider: voiceProvider,
        providerConfig
      });
      setSavedVoiceConfig(preference.providerConfig ?? {});
      setVoiceConfigDraft({});
      message.success('语音识别参数已保存');
    } catch {
      message.error('语音识别参数保存失败，请稍后重试');
    } finally {
      setVoiceSaving(false);
    }
  }

  function handleLogout() {
    logout();
    navigate('/', { replace: true });
  }

  function handleSectionChange(nextSection: string) {
    setSection(nextSection);
    const params = new URLSearchParams(location.search);
    params.set('section', nextSection);
    navigate(
      {
        pathname: location.pathname,
        search: `?${params.toString()}`
      },
      { replace: true }
    );
  }

  const modelOptions = useMemo(
    () => [
      { value: 'auto', label: '自动选择' },
      ...(models.data ?? []).map((model) => ({
        value: model.modelCatalogId || model.modelId,
        label: model.displayName || model.modelId
      }))
    ],
    [models.data]
  );
  const modelValue = defaults.modelId;

  return (
    <main className="app-settings-page" aria-label={t('settings.common.root')}>
      <div className="app-settings-page-body">
        <AdvancedSettings
          variant="page"
          showSectionTitle
          title={t('settings.common.root')}
          navTitle={t('settings.common.root')}
          navDescription="按你的习惯配置 KeeCo"
          activeSection={section}
          onSectionChange={handleSectionChange}
          searchPlaceholder={t('settings.common.searchPlaceholder')}
          emptyLabel={t('settings.common.noMatches')}
          navHost={settingsNavHost}
          sections={[
            {
              id: 'overview',
              label: '主页',
              description: '查看当前配置，快速进入常用设置。',
              icon: <House size={16} />,
              keywords: ['主页', '概览', '设置'],
              content: (
                <SettingsOverview
                  userName={user?.name}
                  userDetail={signedIn ? user?.email : undefined}
                  styleLabel={styleNames[desktopStyle]}
                  languageLabel={
                    languageOptions.find((option) => option.value === currentLanguage)?.label ??
                    currentLanguage
                  }
                  modelLabel={
                    modelOptions.find((option) => option.value === modelValue)?.label ?? modelValue
                  }
                  onSectionChange={handleSectionChange}
                />
              )
            },
            {
              id: 'appearance',
              label: t('settings.tabs.appearance'),
              description: '调整桌面风格、语言、主题和文字显示。',
              icon: <Palette size={16} />,
              keywords: [
                '主题',
                '语言',
                '外观',
                '字体',
                '字号',
                '桌面',
                '系统',
                'Windows',
                'macOS',
                'Android',
                'iOS'
              ],
              content: (
                <>
                  <DesktopStyleSettings />
                  <AppearanceSettings
                    sections={['language', 'themeMode', 'themePackage', 'fontFamily', 'fontSize']}
                    currentLanguage={currentLanguage}
                    onLanguageChange={(value) => void i18n.changeLanguage(value)}
                    themeMode={themeMode}
                    resolvedThemeMode={resolvedThemeMode}
                    themePackageId={themePackageId}
                    customThemeColor={customThemeColor}
                    onThemeModeChange={setThemeMode}
                    onThemePackageChange={setThemePackageId}
                    onCustomThemeColorChange={setCustomThemeColor}
                    fontId={fontId}
                    onFontIdChange={setFontId}
                    fontSize={fontSize}
                    onFontSizeChange={setFontSize}
                  />
                </>
              )
            },
            {
              id: 'collaboration',
              label: '协作',
              description: '为新协作设定模型、执行权限和语音输入。',
              icon: <Bot size={16} />,
              keywords: ['模型', '权限', '推理', '速度', '协作'],
              content: (
                <form
                  className="app-settings-form tlaic-appearance"
                  aria-label="协作基础参数"
                  onSubmit={(event) => event.preventDefault()}
                >
                  <p className="app-settings-form-lead">新协作沿用这些默认值。</p>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>默认模型</strong>
                      </div>
                      <Select
                        aria-label="默认模型"
                        value={modelValue}
                        options={
                          modelOptions.some((option) => option.value === modelValue)
                            ? modelOptions
                            : [{ value: modelValue, label: modelValue }, ...modelOptions]
                        }
                        loading={models.isLoading}
                        popupMatchSelectWidth
                        {...settingsSelectPopup}
                        onChange={(modelId) => persist({ modelId })}
                      />
                    </div>
                  </section>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>执行权限</strong>
                      </div>
                      <div
                        className="tlaic-appearance-choice-grid"
                        role="radiogroup"
                        aria-label="执行权限"
                      >
                        {permissionOptions.map((option) => {
                          const Icon = option.icon;
                          const selected = defaults.permission === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-label={option.label}
                              aria-checked={selected}
                              className={`tlaic-appearance-choice${
                                selected ? ' tlaic-appearance-choice-selected' : ''
                              }`}
                              onClick={() => persist({ permission: option.value })}
                            >
                              <span className="tlaic-appearance-option-icon">
                                <Icon size={19} />
                              </span>
                              <span>
                                <strong>{option.label}</strong>
                                <small>{option.hint}</small>
                              </span>
                              {selected ? <AppearanceSelectedBadge /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>推理强度</strong>
                      </div>
                      <div
                        className="tlaic-appearance-choice-grid"
                        role="radiogroup"
                        aria-label="推理强度"
                      >
                        {thinkingOptions.map((option) => {
                          const selected = defaults.thinking === option;
                          return (
                            <button
                              key={option}
                              type="button"
                              role="radio"
                              aria-label={collaborationThinkingLabels[option]}
                              aria-checked={selected}
                              className={`tlaic-appearance-choice tlaic-appearance-choice-plain${
                                selected ? ' tlaic-appearance-choice-selected' : ''
                              }`}
                              onClick={() => persist({ thinking: option })}
                            >
                              <span>
                                <strong>{collaborationThinkingLabels[option]}</strong>
                              </span>
                              {selected ? <AppearanceSelectedBadge /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>速度</strong>
                      </div>
                      <div
                        className="tlaic-appearance-choice-grid"
                        role="radiogroup"
                        aria-label="速度"
                      >
                        {speedOptions.map((option) => {
                          const selected = defaults.speed === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-label={option.label}
                              aria-checked={selected}
                              className={`tlaic-appearance-choice tlaic-appearance-choice-plain${
                                selected ? ' tlaic-appearance-choice-selected' : ''
                              }`}
                              onClick={() => persist({ speed: option.value })}
                            >
                              <span>
                                <strong>{option.label}</strong>
                              </span>
                              {selected ? <AppearanceSelectedBadge /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>语音输入</strong>
                        <small>输入框麦克风按钮使用的识别方案</small>
                      </div>
                      <div
                        className="tlaic-appearance-choice-grid"
                        role="radiogroup"
                        aria-label="语音输入"
                      >
                        {voiceModeOptions.map((option) => {
                          const selected = voiceMode === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-label={option.label}
                              aria-checked={selected}
                              className={`tlaic-appearance-choice tlaic-appearance-choice-plain${
                                selected ? ' tlaic-appearance-choice-selected' : ''
                              }`}
                              onClick={() => selectVoiceMode(option.value)}
                            >
                              <span>
                                <strong>{option.label}</strong>
                                <small>{option.hint}</small>
                              </span>
                              {selected ? <AppearanceSelectedBadge /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {voiceMode === 'stream' ? (
                      <div className="app-settings-voice-config" aria-label="流式识别参数">
                        <div className="tlaic-appearance-row">
                          <div className="tlaic-appearance-row-heading">
                            <strong>识别服务</strong>
                            <small>
                              自行配置后优先使用；未配置时沿用管理员提供的语音服务
                              {tenantAsrEnabled === false ? '（当前未配置）' : ''}
                            </small>
                          </div>
                          <Select<AsrProviderKey>
                            aria-label="语音识别供应商"
                            value={voiceProvider}
                            style={{ minWidth: 220 }}
                            {...settingsSelectPopup}
                            onChange={(value) => {
                              setVoiceProvider(value);
                              setVoiceConfigDraft({});
                            }}
                            options={asrProviderKeys.map((key) => ({
                              value: key,
                              label: asrProviderName(key)
                            }))}
                          />
                        </div>
                        <div className="app-settings-voice-config-grid">
                          {asrProviderFields[voiceProvider].map((field) => {
                            const label = asrProviderFieldName(voiceProvider, field.name);
                            const savedValue = savedVoiceConfig[field.name];
                            const secretConfigured =
                              typeof savedValue === 'object' && savedValue.configured;
                            const savedText = typeof savedValue === 'string' ? savedValue : '';
                            const draft = voiceConfigDraft[field.name] ?? '';
                            return (
                              <label key={field.name} className="app-settings-voice-config-field">
                                <span>
                                  {label}
                                  {field.required ? ' *' : ''}
                                  {field.secret && secretConfigured ? (
                                    <small>（已配置）</small>
                                  ) : null}
                                </span>
                                {field.secret ? (
                                  <Input.Password
                                    autoComplete="new-password"
                                    value={draft}
                                    placeholder={field.placeholder || label}
                                    onChange={(event) =>
                                      setVoiceConfigDraft((current) => ({
                                        ...current,
                                        [field.name]: event.target.value
                                      }))
                                    }
                                  />
                                ) : (
                                  <Input
                                    value={draft || savedText}
                                    placeholder={field.placeholder}
                                    onChange={(event) =>
                                      setVoiceConfigDraft((current) => ({
                                        ...current,
                                        [field.name]: event.target.value
                                      }))
                                    }
                                  />
                                )}
                              </label>
                            );
                          })}
                        </div>
                        <Button
                          type="primary"
                          loading={voiceSaving}
                          disabled={Object.values(voiceConfigDraft).every((value) => !value.trim())}
                          onClick={() => void saveVoiceConfig()}
                        >
                          保存语音识别参数
                        </Button>
                      </div>
                    ) : null}
                  </section>
                </form>
              )
            },
            {
              id: 'channels',
              label: '渠道绑定',
              description: '管理接收与发送消息的外部渠道。',
              icon: <Link2 size={16} />,
              keywords: ['渠道', '绑定', '微信', 'Telegram', '机器人'],
              content: signedIn ? (
                <ProfileChannelBindingsSection />
              ) : (
                <SignedOutSettingsHint label="渠道绑定" />
              )
            },
            {
              id: 'account',
              label: t('settings.tabs.account'),
              description: '查看身份信息并管理登录安全。',
              icon: <UserRound size={16} />,
              keywords: ['账号', '安全', '个人资料', '角色', '退出'],
              content: signedIn ? (
                <AccountSettingsPanel onLogout={handleLogout} />
              ) : (
                <SignedOutSettingsHint label="账号与安全" />
              )
            },
            {
              id: 'advanced',
              label: '高级设置',
              description: '设置任务运行期间追加消息的处理方式。',
              icon: <Settings size={16} />,
              keywords: ['消息', '追加', '排队', '立即执行'],
              content: (
                <section className="tlaic-appearance-row-panel">
                  <div className="tlaic-appearance-row">
                    <div className="tlaic-appearance-row-heading">
                      <strong>消息追加方式</strong>
                      <p>保存后对所有会话生效。</p>
                    </div>
                    <Select
                      aria-label="消息追加方式"
                      value={appendMode}
                      onChange={setAppendMode}
                      options={[
                        { value: 'queue', label: '排队（默认）' },
                        { value: 'immediate', label: '立即执行' }
                      ]}
                      {...settingsSelectPopup}
                    />
                  </div>
                  <p>排队：当前任务结束后处理，消息保留在队列区，可编辑或删除。</p>
                  <p>
                    立即执行：消息立即显示在对话中，当前任务继续，在下一次工具调用开始时拼接进上下文。
                  </p>
                </section>
              )
            },
            {
              id: 'about',
              label: '关于',
              description: '查看 KeeCo 版本、产品文档和更新记录。',
              icon: <Info size={16} />,
              keywords: ['关于', '版本', '文档', 'KeeCo'],
              content: <AboutSettingsPanel />
            }
          ]}
        />
      </div>
    </main>
  );
}

function SettingsOverview({
  userName,
  userDetail,
  styleLabel,
  languageLabel,
  modelLabel,
  onSectionChange
}: {
  userName?: string;
  userDetail?: string;
  styleLabel: string;
  languageLabel: string;
  modelLabel: string;
  onSectionChange: (section: string) => void;
}) {
  const shortcuts = [
    { id: 'appearance', label: '外观', detail: `${styleLabel} · ${languageLabel}`, icon: Palette },
    { id: 'collaboration', label: '协作', detail: `默认模型：${modelLabel}`, icon: Bot },
    { id: 'channels', label: '渠道绑定', detail: '连接消息与工作空间', icon: Link2 },
    { id: 'account', label: '账号与安全', detail: '身份、密码与登录', icon: Shield }
  ];

  return (
    <div className="app-settings-overview">
      <section className="app-settings-overview-profile" aria-label="当前账号">
        <span className="app-settings-overview-avatar" aria-hidden="true">
          {userName ? <NameAvatar fullText={userName} size={54} /> : <UserRound size={27} />}
        </span>
        <div>
          <span>当前账号</span>
          <strong>{userName || '尚未登录'}</strong>
          <small>{userDetail || '登录后可同步账号与协作设置'}</small>
        </div>
        <button type="button" onClick={() => onSectionChange('account')}>
          账号与安全 <ChevronRight size={16} aria-hidden />
        </button>
      </section>
      <div className="app-settings-overview-heading">
        <h3>常用设置</h3>
        <span>选择一个类别继续</span>
      </div>
      <div className="app-settings-overview-grid">
        {shortcuts.map((shortcut) => {
          const Icon = shortcut.icon;
          return (
            <button key={shortcut.id} type="button" onClick={() => onSectionChange(shortcut.id)}>
              <span className="app-settings-overview-shortcut-icon">
                <Icon size={20} aria-hidden />
              </span>
              <span className="app-settings-overview-shortcut-copy">
                <strong>{shortcut.label}</strong>
                <small>{shortcut.detail}</small>
              </span>
              <ChevronRight size={17} aria-hidden />
            </button>
          );
        })}
      </div>
      <button
        className="app-settings-overview-about"
        type="button"
        onClick={() => onSectionChange('about')}
      >
        <Info size={17} aria-hidden />
        关于 KeeCo <ChevronRight size={16} aria-hidden />
      </button>
    </div>
  );
}

function AccountSettingsPanel({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [editingPassword, setEditingPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [form] = Form.useForm<{
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }>();

  async function submitPassword() {
    const values = await form.validateFields();
    setSavingPassword(true);
    try {
      await authApi.changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword
      });
      form.resetFields();
      setEditingPassword(false);
      message.success(t('auth.changePasswordSuccess'));
    } catch {
      message.error(t('auth.changePasswordFailed'));
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="app-settings-form tlaic-appearance app-settings-account">
      <section className="tlaic-appearance-row-panel">
        <div className="app-settings-row">
          <div className="app-settings-account-identity">
            <span className="app-settings-account-avatar" aria-hidden="true">
              <NameAvatar fullText={user?.name ?? ''} size={44} />
            </span>
            <div>
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
            </div>
          </div>
          <Popconfirm
            title="退出当前账号？"
            okText="退出"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={onLogout}
          >
            <Button danger icon={<LogOut size={15} aria-hidden />}>
              退出登录
            </Button>
          </Popconfirm>
        </div>
      </section>
      <AccountWorkContexts />
      <section className="tlaic-appearance-row-panel">
        <div className="app-settings-row">
          <div className="app-settings-row-title">
            <strong>角色</strong>
          </div>
          <span className="app-settings-row-value">{formatRoleSummary(user?.roles)}</span>
        </div>
        <div className="app-settings-row">
          <div className="app-settings-row-title">
            <strong>用户 ID</strong>
          </div>
          <span className="app-settings-row-value">{user?.id || '未分配'}</span>
        </div>
        <div className="app-settings-row app-settings-row-stack">
          <div className="app-settings-row">
            <div className="app-settings-row-title">
              <strong>修改密码</strong>
              <small>至少 8 位</small>
            </div>
            <Button onClick={() => setEditingPassword((current) => !current)}>
              {editingPassword ? '收起' : '修改'}
            </Button>
          </div>
          {editingPassword ? (
            <Form
              form={form}
              layout="vertical"
              className="app-settings-password"
              aria-label="修改密码"
              onFinish={() => void submitPassword()}
            >
              <Form.Item
                name="currentPassword"
                label={t('auth.currentPassword')}
                rules={[{ required: true, message: t('auth.currentPasswordRequired') }]}
              >
                <Input.Password autoComplete="current-password" />
              </Form.Item>
              <Form.Item
                name="newPassword"
                label={t('auth.newPassword')}
                rules={[
                  { required: true, message: t('auth.newPasswordRequired') },
                  { min: 8, message: t('auth.newPasswordMin') }
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                name="confirmPassword"
                label={t('auth.confirmPassword')}
                dependencies={['newPassword']}
                rules={[
                  { required: true, message: t('auth.confirmPasswordRequired') },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      if (!value || getFieldValue('newPassword') === value)
                        return Promise.resolve();
                      return Promise.reject(new Error(t('auth.confirmPasswordMismatch')));
                    }
                  })
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={savingPassword}>
                保存密码
              </Button>
            </Form>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function AboutSettingsPanel() {
  return (
    <div className="app-settings-form tlaic-appearance">
      <section className="tlaic-appearance-row-panel">
        <div className="app-settings-about-brand">
          <img src="/keeco.png" alt="" aria-hidden="true" />
          <div>
            <strong>KeeCo</strong>
            {appVersion ? <span>版本 {appVersion}</span> : null}
          </div>
        </div>
      </section>
      <section className="tlaic-appearance-row-panel">
        <ul className="app-settings-about-links">
          <li>
            <a href="/docs/app/" target="_blank" rel="noreferrer">
              <span>产品文档</span>
              <ExternalLink size={16} aria-hidden />
            </a>
          </li>
          <li>
            <a href="/docs/app/changelog">
              <span>更新记录</span>
              <ChevronRight size={16} aria-hidden />
            </a>
          </li>
        </ul>
      </section>
      <section className="tlaic-appearance-row-panel">
        <p className="app-settings-about-legal">版权所有 {new Date().getFullYear()} KeeCo</p>
      </section>
    </div>
  );
}

function AppearanceSelectedBadge() {
  return (
    <span className="tlaic-appearance-selected-badge" aria-hidden="true">
      <Check size={13} />
    </span>
  );
}

function SignedOutSettingsHint({ label }: { label: string }) {
  const { requestLogin } = useAuthChallenge();
  return (
    <div className="app-settings-info">
      <p className="app-settings-form-lead">登录后可管理{label}。</p>
      <Button onClick={() => requestLogin("manual")}>登录 KeeCo</Button>
    </div>
  );
}

function formatRoleSummary(roles: string[] | undefined): string {
  if (!roles?.length) return '成员';
  const labels: Record<string, string> = {
    member: '成员',
    employee: '成员',
    tenant_admin: '租户管理员',
    tenantAdmin: '租户管理员',
    system_admin: '系统管理员',
    systemAdmin: '系统管理员',
    platform_operator: '平台运营'
  };
  return roles.map((role) => labels[role] ?? role).join(' / ');
}
