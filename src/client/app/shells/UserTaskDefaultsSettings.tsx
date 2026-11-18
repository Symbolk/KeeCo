import { authSubjectId } from '@keeco/shared/auth/subject';
import { DocumentOperationSettings } from '@keeco/plugins/builtin/office/client/OfficeReferenceSettings';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { createPortal } from 'react-dom';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { changeInterfaceLanguage } from '@keeco/shared/i18n';
import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import { LocalPerformanceSettings } from './LocalPerformanceSettings';
import { useHostFeature } from '../../shared/host/useHostFeature';
import { DecisionSettings } from './DecisionSettings';
import { AgentFullAccessConfirmation } from '@keeco/components/advanced/AgentFullAccessConfirmation';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { languageOptions, type LanguageCode } from '@keeco/shared/domain/i18n';
import { AppearanceSettings } from '@keeco/components/advanced';
import { Button, Select } from '@keeco/components/basic';
import { Settings } from 'lucide-react';
import { SettingsSection } from '@keeco/components/advanced/PageSkeletons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { GeneralSettingsIndex } from '../settings/GeneralSettingsIndex';
import { setHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import {
  defaultAppearanceFontId,
  defaultAppearanceFontSizeLevel,
  defaultCustomThemeColor,
  defaultThemePackageId
} from '@keeco/shared/theme';
import { HomeLayoutSettings } from '../settings/HomeLayoutSettings';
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
import { VoiceInputSettings } from '@keeco/plugins/builtin/speech/client/VoiceInputSettings';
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
  const desktopWindow = useDesktopWindow();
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
  const currentLanguage = languageOptions.some((option) => option.value === i18n.language)
    ? (i18n.language as LanguageCode)
    : 'zh-CN';

  useEffect(() => {
    const requested = new URLSearchParams(location.search).get('section') ?? '';
    const anchors: Record<string, string> = {
      appearance: 'appearance',
      preferences: 'task-preferences',
      documents: 'document-operations',
      collaboration: 'task-preferences',
      decisions: 'decisions',
      about: 'about',
      voice: 'voice',
      performance: 'performance'
    };
    const hashAnchor = [...Object.values(anchors), 'home-layout'].find(
      (id) => location.hash === `#settings-${id}`
    );
    const anchor = hashAnchor ?? anchors[requested];
    if (anchor) {
      document.getElementById(`settings-${anchor}`)?.scrollIntoView?.({ block: 'start' });
    }
  }, [location.search, location.hash]);

  function persist(patch: Partial<UserTaskDefaults>) {
    setPreferenceSaveError(!updateDefaults(patch));
  }

  const [languageError, setLanguageError] = useState(false);

  const appearanceProps = {
    labels: {
      themePackage: t('settings.appearance.themePackageShort'),
      fontSize: t('settings.appearance.fontSizeShort')
    },
    currentLanguage,
    onLanguageChange: (value: LanguageCode) => {
      setLanguageError(false);
      void changeInterfaceLanguage(value).catch(() => setLanguageError(true));
    },
    themeMode,
    resolvedThemeMode,
    themePackageId,
    customThemeColor,
    onThemeModeChange: setThemeMode,
    onThemePackageChange: setThemePackageId,
    onCustomThemeColorChange: setCustomThemeColor,
    fontId,
    onFontIdChange: setFontId,
    fontSize,
    onFontSizeChange: setFontSize
  };

  if (section === 'general') return <GeneralSettingsIndex />;
  const resetAppearance = () => {
    try {
      setThemeMode('system');
      setThemePackageId(defaultThemePackageId);
      setCustomThemeColor(defaultCustomThemeColor);
      setFontId(defaultAppearanceFontId);
      setFontSize(defaultAppearanceFontSizeLevel);
      setHomeDisplayMode('list', authSubjectId(user));
      setPreferenceSaveError(false);
    } catch {
      setPreferenceSaveError(true);
    }
  };

  return (
    <main className="app-settings-page" aria-label={t('settings.common.root')}>
      {section === 'appearance' &&
        desktopWindow?.titlebarElement &&
        createPortal(
          <Button color="primary" onClick={resetAppearance}>
            {interfaceCopy('恢复默认')}
          </Button>,
          desktopWindow.titlebarElement
        )}
      <div className="app-settings-page-body">
        {!settingsLayout && (
          <header className="app-settings-page-heading">
            <h1>{t('settings.common.root')}</h1>
          </header>
        )}
        {(show('general') || show('appearance')) && (
          <>
            <SettingsSection
              title={section === 'appearance' ? undefined : interfaceCopy('外观')}
              className="general-settings-card"
            >
              {section === 'appearance' && !desktopWindow?.titlebarElement && (
                <div className="settings-appearance-actions">
                  <Button color="primary" onClick={resetAppearance}>
                    {interfaceCopy('恢复默认')}
                  </Button>
                </div>
              )}
              <AppearanceSettings
                {...appearanceProps}
                sections={['language', 'themeMode', 'themePackage', 'fontFamily', 'fontSize']}
                themeModeDisplay="select"
              >
                {(show('general') || section === 'appearance') && <HomeLayoutSettings />}
              </AppearanceSettings>
              <section className="settings-appearance-preview" aria-label={interfaceCopy('预览')}>
                <h2>{interfaceCopy('预览')}</h2>
                <p>{interfaceCopy('KeeCo 与你一起组织工作')}</p>
                <p>{interfaceCopy('会议记录、项目文件与后续任务')}</p>
              </section>
              {languageError ? <p role="alert">{t('errors.language_save_failed')}</p> : null}
              {preferenceSaveError && <p role="alert">{interfaceCopy('外观恢复失败，请重试。')}</p>}
            </SettingsSection>
          </>
        )}
        {(show('general') || show('preferences')) && (
          <SettingsSection title={interfaceCopy('会话')} className="general-settings-card">
            <div className="keeco-appearance">
              {section === 'preferences' && (
                <AppearanceRow title={interfaceCopy('默认模型')}>
                  <Link to="/settings/models">{interfaceCopy('管理模型')}</Link>
                </AppearanceRow>
              )}
              {(show('general') || show('preferences')) && (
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
                  <AppearanceRow
                    id="settings-task-preferences"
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
                        label: interfaceCopy(collaborationThinkingLabels[value])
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
                </>
              )}
            </div>
          </SettingsSection>
        )}
        {(show('general') || show('preferences')) && (
          <SettingsSection title={interfaceCopy('文档')} className="general-settings-card">
            <div id="settings-document-operations">
              <DocumentOperationSettings subjectId={authSubjectId(user)} />
            </div>
          </SettingsSection>
        )}
        {show('preferences') && !nativeMobile && (
          <SettingsSection title={interfaceCopy('决策')} className="general-settings-card">
            <div className="keeco-appearance">
              <DecisionSettings />
            </div>
          </SettingsSection>
        )}
        {!nativeMobile && (
          <>
            {section === 'voice' && (
              <section
                id="settings-voice"
                className="app-settings-section general-settings-card"
                aria-label={interfaceCopy('语音输入')}
              >
                {signedIn ? (
                  <>
                    {!settingsLayout && (
                      <h2 className="app-settings-subheading">{interfaceCopy('语音输入')}</h2>
                    )}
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
                className="app-settings-section general-settings-card"
                aria-label={interfaceCopy('性能与存储')}
              >
                {(!settingsLayout || section === 'all') && (
                  <h2 className="app-settings-subheading">{interfaceCopy('性能与存储')}</h2>
                )}
                <LocalPerformanceSettings />
              </section>
            )}
          </>
        )}
        {show('about') && (
          <section
            className="app-settings-section keeco-appearance"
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
