import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import { DefaultModelSetup } from '../onboarding/DefaultModelSetup';
import { LocalPerformanceSettings } from './LocalPerformanceSettings';
import { DecisionSettings } from './DecisionSettings';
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

const permissionOptions: Array<{
  value: CollaborationPermissionMode;
  label: string;
  hint: string;
}> = [
  {
    value: 'always_ask',
    label: '请求批准',
    hint: '会话内部操作之外的工具调用均先询问'
  },
  {
    value: 'on_demand',
    label: '帮我批准',
    hint: '修改已有数据或产生外部影响时询问'
  },
  {
    value: 'full_access',
    label: '完全访问',
    hint: '免除工具批准询问，仍受资源权限和沙箱限制'
  }
];

const thinkingOptions: CollaborationThinkingMode[] = ['low', 'standard', 'high'];
const speedOptions: Array<{ value: CollaborationSpeedMode; label: string }> = [
  { value: 'fast', label: '快速' },
  { value: 'balanced', label: '平衡' },
  { value: 'stable', label: '稳定' }
];
const appVersion = (import.meta.env.VITE_APP_VERSION ?? '').trim();

export function UserTaskDefaultsSettings({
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

export function UserTaskDefaultsSettingsPage() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { status, user } = useAuth();
  const signedIn = status === 'authenticated';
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
    scopeKey: user?.accountId
  });
  const currentLanguage = languageOptions.some((option) => option.value === i18n.language)
    ? (i18n.language as LanguageCode)
    : 'zh-CN';

  useEffect(() => {
    const requested = new URLSearchParams(location.search).get('section') ?? '';
    const anchors: Record<string, string> = {
      preferences: 'task-preferences',
      collaboration: 'task-preferences',
      decisions: 'decisions',
      about: 'about',
      voice: 'voice',
      performance: 'performance'
    };
    if (anchors[requested]) {
      document
        .getElementById(`settings-${anchors[requested]}`)
        ?.scrollIntoView?.({ block: 'start' });
    }
  }, [location.search]);

  function persist(patch: Partial<UserTaskDefaults>) {
    setPreferenceSaveError(!updateDefaults(patch));
  }

  const modelOptions = useMemo(
    () => [
      { value: 'auto', label: '自动选择' },
      ...(models.data ?? []).map((model) => ({
        value: model.modelCatalogId || model.modelId,
        label: `${model.displayName || model.modelId} · ${model.providerName || '模型服务'}`,
        disabled: Boolean(model.unavailableReason)
      }))
    ],
    [models.data]
  );
  const modelValue = defaultModel.data?.defaultModelId ?? 'auto';

  return (
    <main className="app-settings-page" aria-label={t('settings.common.root')}>
      <div className="app-settings-page-body">
        <header className="app-settings-page-heading">
          <h1>{t('settings.common.root')}</h1>
          <p>调整界面显示与日常使用偏好。</p>
        </header>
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
        >
          <AppearanceRow
            title={t('settings.general.messageAppendMode')}
            description={t(
              `settings.general.messageAppend${appendMode === 'queue' ? 'Queue' : 'Immediate'}Description`
            )}
          >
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

          <AppearanceRow
            id="settings-task-preferences"
            title="默认模型"
            description="新任务优先使用的模型，自动选择会按可用模型分配。"
          >
            <div className="general-settings-model-control">
              <Select
                aria-label="默认模型"
                value={modelValue}
                options={
                  modelOptions.some((option) => option.value === modelValue)
                    ? modelOptions
                    : [
                        {
                          value: modelValue,
                          label: defaultModel.data?.displayName ?? modelValue
                        },
                        ...modelOptions
                      ]
                }
                loading={models.isLoading || defaultModel.isLoading || defaultModel.save.isPending}
                disabled={!defaultModel.data || defaultModel.save.isPending}
                onOpenChange={(open) => {
                  if (open)
                    models.providers.forEach((provider) => models.loadProviderModels(provider.id));
                }}
                popupMatchSelectWidth
                {...appearanceSelectProps}
                onChange={(modelId) => defaultModel.save.mutate(modelId)}
              />
              <Button type="text" onClick={() => setModelSetupOpen(true)}>
                连接或配置模型
              </Button>
            </div>
          </AppearanceRow>
          {modelSetupOpen && <DefaultModelSetup onClose={() => setModelSetupOpen(false)} />}
          {(defaultModel.errorMessage || defaultModel.save.isError) && (
            <p role="alert">
              {defaultModel.save.isError ? '默认模型保存失败，请重试。' : defaultModel.errorMessage}
            </p>
          )}
          <AppearanceRow
            title="执行权限"
            description={`新任务默认权限。${permissionOptions.find((option) => option.value === defaults.permission)?.hint ?? ''}。`}
          >
            <Select
              aria-label="执行权限"
              value={defaults.permission}
              options={permissionOptions}
              onChange={(permission: CollaborationPermissionMode) => {
                if (permission === 'full_access') setConfirmFullAccess(true);
                else persist({ permission });
              }}
              {...appearanceSelectProps}
            />
          </AppearanceRow>
          <AppearanceRow
            title="推理强度"
            description="设置新任务的思考深度，实际支持程度取决于所用模型。"
          >
            <Select
              aria-label="推理强度"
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
            title="速度"
            description="设置新任务的响应速度偏好，实际支持程度取决于所用模型。"
          >
            <Select
              aria-label="速度"
              value={defaults.speed}
              options={speedOptions}
              onChange={(speed: CollaborationSpeedMode) => persist({ speed })}
              {...appearanceSelectProps}
            />
          </AppearanceRow>
          {preferenceSaveError && (
            <p role="alert">偏好尚未保存，当前仅临时生效。请检查本机存储后重新选择。</p>
          )}
          <DecisionSettings />
        </AppearanceSettings>
        <section id="settings-voice" className="app-settings-section" aria-label="语音输入">
          {signedIn ? (
            <>
              <header className="settings-detail-intro">
                <h2>语音输入</h2>
                <p>选择识别方式，配置输入框麦克风使用的语音服务。</p>
              </header>
              <VoiceInputSettings key={user?.id} showIntro={false} />
            </>
          ) : (
            <SignedOutSettingsHint label="语音输入" />
          )}
        </section>
        <section id="settings-performance" className="app-settings-section" aria-label="性能与存储">
          <header className="settings-detail-intro">
            <h2>性能与存储</h2>
            <p>查看本机运行与空间占用。</p>
          </header>
          <LocalPerformanceSettings />
        </section>
        <section className="app-settings-section tlaic-appearance" aria-label="应用信息">
          <AboutSettingsPanel />
        </section>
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
  const desktop = Boolean(readHostBridge());
  return (
    <>
      <AppearanceRow id="settings-about" title="关于 KeeCo" description="版本信息与应用更新。">
        <div className="general-settings-version">
          {desktop ? (
            <DesktopUpdateButton details />
          ) : (
            <>
              <span>{appVersion ? `版本 ${appVersion}` : '版本信息暂不可用'}</span>
              <Link to="/download">下载应用</Link>
            </>
          )}
        </div>
      </AppearanceRow>
      <AppearanceRow title="产品文档" description="了解功能与使用方法。">
        <a
          className="general-settings-link"
          href="/docs/app/"
          target="_blank"
          rel="noreferrer"
          aria-label="产品文档"
        >
          查看文档
        </a>
      </AppearanceRow>
      <AppearanceRow title="更新记录" description="查看新功能与近期改进。">
        <a className="general-settings-link" href="/docs/app/changelog" aria-label="更新记录">
          查看记录
        </a>
      </AppearanceRow>
    </>
  );
}

function SignedOutSettingsHint({ label }: { label: string }) {
  const { requestLogin } = useAuthChallenge();
  return (
    <div className="settings-detail">
      <header className="settings-detail-intro">
        <h2>{label}</h2>
        <p>登录后可管理{label}。</p>
      </header>
      <Button type="primary" onClick={() => requestLogin('manual')}>
        登录 KeeCo
      </Button>
    </div>
  );
}
