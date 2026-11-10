import { authSubjectId } from '@keeco/shared/auth/subject';
import { ModelLabel } from '@keeco/components/basic/ModelLabel';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { changeInterfaceLanguage } from '@keeco/shared/i18n';
import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import { DefaultModelSetup } from '../onboarding/DefaultModelSetup';
import { LocalPerformanceSettings } from './LocalPerformanceSettings';
import { useHostFeature } from '../../shared/host/useHostFeature';
import { DecisionSettings } from './DecisionSettings';
import { ModelRoutingSettings } from './ModelRoutingSettings';
import { AgentFullAccessConfirmation } from '@keeco/components/advanced/AgentFullAccessConfirmation';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { languageOptions, type LanguageCode } from '@keeco/shared/domain/i18n';
import { useSelfExecutionModels } from '@keeco/shared/hooks';
import { useUserDefaultModel } from '../../shared/hooks/useUserDefaultModel';
import { AppearanceSettings } from '@keeco/components/advanced';
import { Button, Select } from '@keeco/components/basic';
import { Settings } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import { useMessageAppendMode } from '../../shared/systemAppearance/messageAppendMode';
import {
  collaborationThinkingLabels,
  useUserTaskDefaults,
  type UserTaskDefaults,
  type CollaborationPermissionMode,
  type CollaborationSpeedMode,
  type CollaborationThinkingMode
} from '../pages/userTaskDefaults';
import { useAppSitePreferences } from '../sitePreferences';
import './UserTaskDefaultsSettings.css';
import { VoiceInputSettings } from './VoiceInputSettings';
import { DesktopUpdateButton } from '../components/DesktopUpdateButton';
import { readHostBridge } from '../../shared/host/hostBridge';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';

const permissionOptions: Array<{
  value: CollaborationPermissionMode;
  label: string;
  hint: string;
}> = [
  {
    value: 'always_ask',
    get label() {
      return interfaceCopy('请求批准');
    },
    get hint() {
      return interfaceCopy('会话内部操作之外的工具调用均先询问');
    }
  },
  {
    value: 'on_demand',
    get label() {
      return interfaceCopy('帮我批准');
    },
    get hint() {
      return interfaceCopy('修改已有数据或产生外部影响时询问');
    }
  },
  {
    value: 'full_access',
    get label() {
      return interfaceCopy('完全访问');
    },
    get hint() {
      return interfaceCopy('免除工具批准询问，仍受资源权限和沙箱限制');
    }
  }
];

const thinkingOptions: CollaborationThinkingMode[] = ['low', 'standard', 'high'];
const speedOptions: Array<{ value: CollaborationSpeedMode; label: string }> = [
  {
    value: 'fast',
    get label() {
      return interfaceCopy('快速');
    }
  },
  {
    value: 'balanced',
    get label() {
      return interfaceCopy('平衡');
    }
  },
  {
    value: 'stable',
    get label() {
      return interfaceCopy('稳定');
    }
  }
];
const appVersion = (import.meta.env.VITE_APP_VERSION ?? '').trim();

export function UserTaskDefaultsSettings({
  collapsed,
  onNavigate
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const location = useLocation();
  const active = location.pathname === '/settings';
  const returnTo = `${location.pathname}${location.search}`;

  return (
    <Link
      to="/settings"
      state={{ from: returnTo }}
      className={`app-app-sidebar-settings${active ? ' is-active' : ''}`}
      aria-label={interfaceCopy('设置')}
      aria-current={active ? 'page' : undefined}
      onClick={onNavigate}
    >
      <Settings size={18} aria-hidden />
      {collapsed ? null : (
        <span className="app-app-sidebar-settings-label">{interfaceCopy('设置')}</span>
      )}
    </Link>
  );
}

export function UserTaskDefaultsSettingsPage({ section = 'all' }: { section?: string }) {
  const settingsLayout = useSettingsLayout();
  const show = (id: string) =>
    section === 'all' || section === id || (section === 'general' && id !== 'about');
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { status, user } = useAuth();
  const signedIn = status === 'authenticated';
  const localPerformanceAvailable = useHostFeature('localPerformance');
  const nativeMobile = hasMobileNativeCarrier();
  const [homeMode, setHomeMode] = useHomeDisplayMode(authSubjectId(user));
  const [homeModeError, setHomeModeError] = useState(false);
  const [appendMode, setAppendMode] = useMessageAppendMode(user?.id);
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
  const [preferenceSaveError, setPreferenceSaveError] = useState(false);
  const [confirmFullAccess, setConfirmFullAccess] = useState(false);
  const [defaults, updateDefaults] = useUserTaskDefaults();
  const defaultModel = useUserDefaultModel();
  const [modelSetupOpen, setModelSetupOpen] = useState(false);
  const models = useSelfExecutionModels({
    enabled: signedIn,
    includePersonalProviders: true,
    selectedModelId: defaultModel.data?.effectiveModelId ?? undefined,
    scopeKey: authSubjectId(user)
  });
  const currentLanguage = languageOptions.some((option) => option.value === i18n.language)
    ? (i18n.language as LanguageCode)
    : 'zh-CN';

  useEffect(() => {
    const requested = new URLSearchParams(location.search).get('section') ?? '';
    const anchors: Record<string, string> = {
      appearance: 'appearance',
      preferences: 'task-preferences',
      collaboration: 'task-preferences',
      decisions: 'decisions',
      about: 'about',
      voice: 'voice',
      performance: 'performance'
    };
    const anchor = location.hash === '#settings-about' ? 'about' : anchors[requested];
    if (anchor) {
      document.getElementById(`settings-${anchor}`)?.scrollIntoView?.({ block: 'start' });
    }
  }, [location.search, location.hash]);

  function persist(patch: Partial<UserTaskDefaults>) {
    setPreferenceSaveError(!updateDefaults(patch));
  }

  const modelOptions = useMemo(
    () => [
      { value: 'auto', label: interfaceCopy('自动选择') },
      ...(models.data ?? []).map((model) => ({
        value: model.modelCatalogId || model.modelId,
        label: `${model.displayName || model.modelId} · ${model.providerName || interfaceCopy('模型服务')}`,
        modelOrigin: model.modelOrigin,
        enterpriseProvided: model.enterpriseProvided,
        searchLabel: model.displayName || model.modelId,
        disabled: Boolean(model.unavailableReason)
      }))
    ],
    [models.data, interfaceLanguage]
  );
  const displayedModelOptions = modelOptions.map((option) => ({
    ...option,
    label:
      'modelOrigin' in option ? (
        <ModelLabel model={option}>{option.label}</ModelLabel>
      ) : (
        option.label
      )
  }));
  const [languageError, setLanguageError] = useState(false);
  const modelValue = defaultModel.data?.defaultModelId ?? 'auto';

  return (
    <main className="app-settings-page" aria-label={t('settings.common.root')}>
      <div className="app-settings-page-body">
        {!settingsLayout && (
          <header className="app-settings-page-heading">
            <h1>{t('settings.common.root')}</h1>
          </header>
        )}
        {languageError ? <p role="alert">{t('errors.language_save_failed')}</p> : null}
        {(show('general') || show('appearance') || show('preferences')) && (
          <AppearanceSettings
            themeModeDisplay="cards"
            sections={
              section === 'appearance'
                ? ['language', 'themeMode', 'themePackage', 'fontFamily', 'fontSize']
                : section === 'preferences'
                  ? []
                  : ['language', 'themeMode', 'themePackage', 'fontFamily', 'fontSize']
            }
            currentLanguage={currentLanguage}
            onLanguageChange={(value) => {
              setLanguageError(false);
              void changeInterfaceLanguage(value).catch(() => setLanguageError(true));
            }}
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
          >
            {(show('general') || section === 'appearance') && (
              <AppearanceRow title={interfaceCopy('首页布局')}>
                <Select
                  aria-label={interfaceCopy('首页布局')}
                  value={homeMode}
                  options={[
                    { value: 'cards', label: interfaceCopy('卡片') },
                    { value: 'list', label: interfaceCopy('列表') }
                  ]}
                  onChange={(value) => {
                    try {
                      setHomeMode(value);
                      setHomeModeError(false);
                    } catch {
                      setHomeModeError(true);
                    }
                  }}
                  {...appearanceSelectProps}
                />
                {homeModeError && <p role="alert">{interfaceCopy('首页布局保存失败，请重试。')}</p>}
              </AppearanceRow>
            )}
            {show('general') && (
              <AppearanceRow title={t('settings.general.messageAppendMode')}>
                <Select
                  aria-label={t('settings.general.messageAppendMode')}
                  value={appendMode}
                  onChange={setAppendMode}
                  options={[
                    { value: 'queue', label: t('settings.general.queue') },
                    { value: 'immediate', label: t('settings.general.immediate') }
                  ]}
                  {...appearanceSelectProps}
                />
              </AppearanceRow>
            )}

            {show('preferences') && (
              <>
                <h2 className="app-settings-subheading">{interfaceCopy('会话')}</h2>
                <AppearanceRow
                  id="settings-task-preferences"
                  title={interfaceCopy('默认模型')}
                  description={interfaceCopy('用于新任务')}
                >
                  <div className="general-settings-model-control">
                    <Select
                      aria-label={interfaceCopy('默认模型')}
                      value={modelValue}
                      options={
                        modelOptions.some((option) => option.value === modelValue)
                          ? displayedModelOptions
                          : [
                              {
                                value: modelValue,
                                label: (
                                  <ModelLabel
                                    model={{ modelOrigin: defaultModel.data?.modelOrigin }}
                                  >
                                    {defaultModel.data?.displayName ?? modelValue}
                                  </ModelLabel>
                                )
                              },
                              ...displayedModelOptions
                            ]
                      }
                      loading={
                        models.isLoading || defaultModel.isLoading || defaultModel.save.isPending
                      }
                      disabled={!defaultModel.data || defaultModel.save.isPending}
                      onOpenChange={(open) => {
                        if (open)
                          models.providers.forEach((provider) =>
                            models.loadProviderModels(provider.id)
                          );
                      }}
                      popupMatchSelectWidth
                      {...appearanceSelectProps}
                      onChange={(modelId) => defaultModel.save.mutate(modelId)}
                    />
                    <Button type="text" onClick={() => setModelSetupOpen(true)}>
                      {interfaceCopy('连接或配置模型')}
                    </Button>
                  </div>
                </AppearanceRow>
                {modelSetupOpen && <DefaultModelSetup onClose={() => setModelSetupOpen(false)} />}
                {(defaultModel.errorMessage || defaultModel.save.isError) && (
                  <p role="alert">
                    {defaultModel.save.isError
                      ? interfaceCopy('默认模型保存失败，请重试。')
                      : defaultModel.errorMessage}
                  </p>
                )}
                <ModelRoutingSettings
                  key={authSubjectId(user)}
                  subjectId={authSubjectId(user)}
                  models={modelOptions}
                />
                <AppearanceRow
                  title={interfaceCopy('执行权限')}
                  description={interfaceCopy('新任务默认权限。{{v0}}。', {
                    v0: interfaceCopy(
                      permissionOptions.find((option) => option.value === defaults.permission)
                        ?.hint ?? ''
                    )
                  })}
                >
                  <Select
                    aria-label={interfaceCopy('执行权限')}
                    value={defaults.permission}
                    options={permissionOptions.map((option) => ({
                      ...option,
                      label: interfaceCopy(option.label),
                      hint: interfaceCopy(option.hint)
                    }))}
                    onChange={(permission: CollaborationPermissionMode) => {
                      if (permission === 'full_access') setConfirmFullAccess(true);
                      else persist({ permission });
                    }}
                    {...appearanceSelectProps}
                  />
                </AppearanceRow>
                <AppearanceRow
                  title={interfaceCopy('推理强度')}
                  description={interfaceCopy('用于新任务，需模型支持')}
                >
                  <Select
                    aria-label={interfaceCopy('推理强度')}
                    value={defaults.thinking}
                    options={thinkingOptions.map((value) => ({
                      value,
                      label: collaborationThinkingLabels[value]
                    }))}
                    onChange={(thinking: CollaborationThinkingMode) => persist({ thinking })}
                    {...appearanceSelectProps}
                  />
                </AppearanceRow>
                <AppearanceRow
                  title={interfaceCopy('速度')}
                  description={interfaceCopy('用于新任务，需模型支持')}
                >
                  <Select
                    aria-label={interfaceCopy('速度')}
                    value={defaults.speed}
                    options={speedOptions.map((option) => ({
                      ...option,
                      label: interfaceCopy(option.label)
                    }))}
                    onChange={(speed: CollaborationSpeedMode) => persist({ speed })}
                    {...appearanceSelectProps}
                  />
                </AppearanceRow>
                {preferenceSaveError && (
                  <p role="alert">
                    {interfaceCopy('偏好尚未保存，当前仅临时生效。请检查本机存储后重新选择。')}
                  </p>
                )}
                {!nativeMobile && <DecisionSettings />}
              </>
            )}
          </AppearanceSettings>
        )}
        {!nativeMobile && (
          <>
            {show('voice') && (
              <section
                id="settings-voice"
                className="app-settings-section"
                aria-label={interfaceCopy('语音输入')}
              >
                {signedIn ? (
                  <>
                    <h2 className="app-settings-subheading">{interfaceCopy('语音输入')}</h2>
                    <VoiceInputSettings key={user?.id} showIntro={false} />
                  </>
                ) : (
                  <SignedOutSettingsHint label={interfaceCopy('语音输入')} />
                )}
              </section>
            )}
            {show('performance') && signedIn && localPerformanceAvailable && (
              <section
                id="settings-performance"
                className="app-settings-section"
                aria-label={interfaceCopy('性能与存储')}
              >
                <h2 className="app-settings-subheading">{interfaceCopy('性能与存储')}</h2>
                <LocalPerformanceSettings />
              </section>
            )}
          </>
        )}
        {show('about') && (
          <section
            className="app-settings-section tlaic-appearance"
            aria-label={interfaceCopy('应用信息')}
          >
            <AboutSettingsPanel />
          </section>
        )}
      </div>
      {confirmFullAccess ? (
        <AgentFullAccessConfirmation
          scope="defaults"
          onCancel={() => setConfirmFullAccess(false)}
          onConfirm={() => {
            persist({ permission: 'full_access' });
            setConfirmFullAccess(false);
          }}
        />
      ) : null}
    </main>
  );
}

function AboutSettingsPanel() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const desktop = Boolean(readHostBridge());
  return (
    <>
      <AppearanceRow id="settings-about" title={interfaceCopy('关于 KeeCo')}>
        <div className="general-settings-version">
          {desktop ? (
            <DesktopUpdateButton details />
          ) : (
            <>
              <span>
                {appVersion
                  ? interfaceCopy('版本 {{v0}}', { v0: appVersion })
                  : interfaceCopy('版本信息暂不可用')}
              </span>
              <Link to="/download">{interfaceCopy('下载应用')}</Link>
            </>
          )}
        </div>
      </AppearanceRow>
      <AppearanceRow title={interfaceCopy('产品文档')}>
        <a
          className="general-settings-link"
          href="/docs/app/"
          target="_blank"
          rel="noreferrer"
          aria-label={interfaceCopy('产品文档')}
        >
          {interfaceCopy('查看文档')}
        </a>
      </AppearanceRow>
      <AppearanceRow title={interfaceCopy('更新记录')}>
        <a
          className="general-settings-link"
          href="/docs/app/changelog"
          aria-label={interfaceCopy('更新记录')}
        >
          {interfaceCopy('查看记录')}
        </a>
      </AppearanceRow>
    </>
  );
}

function SignedOutSettingsHint({ label }: { label: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { requestLogin } = useAuthChallenge();
  return (
    <div className="settings-detail">
      <header className="settings-detail-intro">
        <h2>{label}</h2>
        <p>
          {interfaceCopy('登录后可管理')}
          {label}。
        </p>
      </header>
      <Button color="primary" onClick={() => requestLogin('manual')}>
        {interfaceCopy('登录 KeeCo')}
      </Button>
    </div>
  );
}
