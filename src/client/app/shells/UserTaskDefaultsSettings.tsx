import { DefaultModelSetup } from '../onboarding/DefaultModelSetup';
import { LocalPerformanceSettings } from './LocalPerformanceSettings';
import { DecisionSettings } from './DecisionSettings';
import { ChoiceCard } from '@keeco/components/basic/ChoiceCard';
import CapabilityAuthorizationPage from '../permissions/CapabilityAuthorizationPage';
import { AgentFullAccessConfirmation } from '@keeco/components/advanced/AgentFullAccessConfirmation';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { SaveButton } from '@keeco/components/basic/Controls';
import { authApi } from '@keeco/shared/api';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { languageOptions, type LanguageCode } from '@keeco/shared/domain/i18n';
import { useSelfExecutionModels } from '@keeco/shared/hooks';
import { useUserDefaultModel } from '../../shared/hooks/useUserDefaultModel';
import { NameAvatar } from '@keeco/components/basic';
import { AdvancedSettings, AppearanceSettings } from '@keeco/components/advanced';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Button, Form, Input, Radio, Select, message } from '@keeco/components/basic';
import {
  BookOpen,
  Bot,
  ChevronRight,
  ExternalLink,
  History,
  Info,
  ListOrdered,
  LogOut,
  Mic,
  Palette,
  Settings,
  Shield,
  ShieldCheck,
  Unlock,
  UserRound,
  Zap
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AccountCredentialSetup } from '../../shared/auth/AccountCredentialSetup';
import { AccountLoginMethods, useAccountLoginMethods } from '../../shared/auth/AccountLoginMethods';
import { AccountWorkContexts } from '../../shared/auth/AccountWorkContexts';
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
import { useAppFrame } from './AppFrame';
import './UserTaskDefaultsSettings.css';
import { VoiceInputSettings } from './VoiceInputSettings';
import { DesktopUpdateButton } from '../components/DesktopUpdateButton';
import { readHostBridge } from '../../shared/host/hostBridge';

const permissionOptions: Array<{
  value: CollaborationPermissionMode;
  label: string;
  hint: string;
  icon: typeof Shield;
}> = [
  {
    value: 'always_ask',
    label: '请求批准',
    hint: '会话内部操作之外的工具调用均先询问',
    icon: Shield
  },
  {
    value: 'on_demand',
    label: '帮我批准',
    hint: '修改已有数据或产生外部影响时询问',
    icon: ShieldCheck
  },
  {
    value: 'full_access',
    label: '完全访问',
    hint: '免除工具批准询问，仍受资源权限和沙箱限制',
    icon: Unlock
  }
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
  'decisions',
  'performance',
  'authorizations',
  'appearance',
  'preferences',
  'voice',
  'advanced',
  'account',
  'about'
]);

function sectionFromSearch(search: string): string {
  const requested = new URLSearchParams(search).get('section') ?? '';
  // Keep existing bookmarked settings URLs working.
  if (requested === 'collaboration') return 'preferences';
  return settingsSectionIds.has(requested) ? requested : 'appearance';
}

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
  const navigate = useNavigate();
  const settingsNavHost = useAppFrame()?.settingsNavHost;
  const unifiedNavigation = useDesktopWindow()?.navigationProvided;
  const { status, logout, user } = useAuth();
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
  const [section, setSection] = useState(() => sectionFromSearch(location.search));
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
    const next = sectionFromSearch(location.search);
    setSection((current) => (current === next ? current : next));
  }, [location.search]);

  function persist(patch: Partial<UserTaskDefaults>) {
    updateDefaults(patch);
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
          navHost={unifiedNavigation ? undefined : settingsNavHost}
          sections={[
            {
              id: 'authorizations',
              label: '能力与授权',
              description: '管理授予智能体的系统能力、文件与命令权限。',
              icon: <Shield size={16} />,
              keywords: ['权限', '授权', '知识库', '通讯录'],
              content: <CapabilityAuthorizationPage />
            },
            {
              id: 'appearance',
              label: t('settings.tabs.appearance'),
              description: '调整语言、主题和文字显示。',
              icon: <Palette size={16} />,
              keywords: ['主题', '语言', '外观', '字体', '字号'],
              content: (
                <>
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
              id: 'preferences',
              label: '任务偏好',
              description: '设置新任务使用的模型、执行权限与响应偏好。',
              icon: <Bot size={16} />,
              keywords: ['模型', '权限', '推理', '速度', '任务', '偏好'],
              content: (
                <form
                  className="app-settings-form tlaic-appearance"
                  aria-label="任务默认设置"
                  onSubmit={(event) => event.preventDefault()}
                >
                  <p className="app-settings-form-lead">新任务使用以下默认设置，修改后自动保存。</p>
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
                            : [
                                {
                                  value: modelValue,
                                  label: defaultModel.data?.displayName ?? modelValue
                                },
                                ...modelOptions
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
                        {...settingsSelectPopup}
                        onChange={(modelId) => defaultModel.save.mutate(modelId)}
                      />
                    </div>
                  </section>
                  <Button type="text" onClick={() => setModelSetupOpen(true)}>
                    连接或配置模型
                  </Button>
                  {modelSetupOpen && <DefaultModelSetup onClose={() => setModelSetupOpen(false)} />}
                  {(defaultModel.errorMessage || defaultModel.save.isError) && (
                    <p role="alert">
                      {defaultModel.save.isError
                        ? '默认模型保存失败，请重试。'
                        : defaultModel.errorMessage}
                    </p>
                  )}
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>执行权限</strong>
                      </div>
                      <Radio.Group
                        className="tlaic-appearance-choice-grid"
                        aria-label="执行权限"
                        value={defaults.permission}
                        onChange={(event) => {
                          const permission = event.target.value as CollaborationPermissionMode;
                          if (permission === 'full_access') setConfirmFullAccess(true);
                          else persist({ permission });
                        }}
                      >
                        {permissionOptions.map((option) => (
                          <ChoiceCard
                            key={option.value}
                            value={option.value}
                            label={option.label}
                            hint={option.hint}
                            icon={<option.icon size={19} />}
                          />
                        ))}
                      </Radio.Group>
                    </div>
                  </section>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>推理强度</strong>
                      </div>
                      <Radio.Group
                        className="tlaic-appearance-choice-grid"
                        aria-label="推理强度"
                        value={defaults.thinking}
                        onChange={(event) =>
                          persist({ thinking: event.target.value as CollaborationThinkingMode })
                        }
                      >
                        {thinkingOptions.map((option) => (
                          <ChoiceCard
                            key={option}
                            value={option}
                            label={collaborationThinkingLabels[option]}
                          />
                        ))}
                      </Radio.Group>
                    </div>
                  </section>
                  <section className="tlaic-appearance-row-panel">
                    <div className="tlaic-appearance-row">
                      <div className="tlaic-appearance-row-heading">
                        <strong>速度</strong>
                      </div>
                      <Radio.Group
                        className="tlaic-appearance-choice-grid"
                        aria-label="速度"
                        value={defaults.speed}
                        onChange={(event) =>
                          persist({ speed: event.target.value as CollaborationSpeedMode })
                        }
                      >
                        {speedOptions.map((option) => (
                          <ChoiceCard
                            key={option.value}
                            value={option.value}
                            label={option.label}
                          />
                        ))}
                      </Radio.Group>
                    </div>
                  </section>
                </form>
              )
            },
            {
              id: 'decisions',
              label: '决策',
              description: '设置各决策点的处理方式。',
              icon: <ListOrdered size={16} />,
              keywords: ['决策', '完成', '恢复'],
              content: <DecisionSettings />
            },
            {
              id: 'performance',
              label: '性能与存储',
              description: '查看本机运行与空间占用。',
              icon: <Zap size={16} />,
              keywords: ['CPU', '内存', '存储', '性能', '磁盘'],
              content: <LocalPerformanceSettings />
            },
            {
              id: 'voice',
              hideSectionTitle: !signedIn,
              label: '语音输入',
              description: '选择识别方式，配置输入框麦克风使用的语音服务。',
              icon: <Mic size={16} />,
              keywords: ['语音', '麦克风', '识别', 'ASR', 'API Key', '讯飞', '阿里云', 'OpenAI'],
              content: signedIn ? (
                <VoiceInputSettings key={user?.id} />
              ) : (
                <SignedOutSettingsHint label="语音输入" />
              )
            },
            {
              id: 'account',
              hideSectionTitle: true,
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
              hideSectionTitle: true,
              label: '高级设置',
              description: '设置任务运行期间追加消息的处理方式。',
              icon: <Settings size={16} />,
              keywords: ['消息', '追加', '排队', '立即执行'],
              content: (
                <div className="settings-detail">
                  <header className="settings-detail-intro">
                    <h2>高级设置</h2>
                    <p>调整任务运行时的消息处理方式。</p>
                  </header>
                  <section
                    className="settings-detail-section"
                    aria-labelledby="append-mode-heading"
                  >
                    <div className="settings-detail-heading">
                      <h3 id="append-mode-heading">消息追加方式</h3>
                      <span>自动保存 · 仅当前设备</span>
                    </div>
                    <p className="settings-detail-help">
                      任务运行中发送新消息时，选择何时交给智能体处理。适用于当前账号在此设备上的所有会话。
                    </p>
                    <div
                      className="settings-mode-options"
                      role="radiogroup"
                      aria-label="消息追加方式"
                    >
                      {(
                        [
                          {
                            value: 'queue',
                            label: '排队处理',
                            tag: '默认',
                            icon: ListOrdered,
                            description: '等待当前任务结束后，再处理新消息。',
                            hint: '发送前可在队列中继续编辑或删除。'
                          },
                          {
                            value: 'immediate',
                            label: '立即追加',
                            icon: Zap,
                            description: '将新消息补充到正在运行的任务中。',
                            hint: '当前任务继续执行，在下一次工具调用开始时读取补充内容。'
                          }
                        ] as const
                      ).map((option) => (
                        <ChoiceCard
                          key={option.value}
                          name="message-append-mode"
                          value={option.value}
                          label={option.label}
                          description={option.description}
                          hint={option.hint}
                          icon={<option.icon size={20} />}
                          badge={'tag' in option ? option.tag : undefined}
                          checked={appendMode === option.value}
                          onChange={() => setAppendMode(option.value)}
                        />
                      ))}
                    </div>
                  </section>
                </div>
              )
            },
            {
              id: 'about',
              hideSectionTitle: true,
              label: '关于',
              description: '查看 KeeCo 版本、产品文档和更新记录。',
              icon: <Info size={16} />,
              keywords: ['关于', '版本', '文档', 'KeeCo'],
              content: <AboutSettingsPanel />
            }
          ]}
        />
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

function AccountSettingsPanel({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const loginMethods = useAccountLoginMethods();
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
    <div className="settings-detail app-settings-account">
      <header className="settings-detail-intro">
        <h2>账号与安全</h2>
        <p>查看当前登录身份，管理密码与账号安全。</p>
      </header>
      <section className="settings-identity" aria-label="当前账号">
        <NameAvatar fullText={user?.name ?? ''} size={48} />
        <div>
          <strong>{user?.name}</strong>
          <span>{user?.email}</span>
        </div>
        <span className="settings-status">已登录</span>
      </section>
      <section className="settings-detail-section" aria-labelledby="account-details-heading">
        <div className="settings-detail-heading">
          <h3 id="account-details-heading">账号信息</h3>
        </div>
        <dl className="settings-account-details">
          <div>
            <dt>使用方式</dt>
            <dd>{loginMethods.data?.localDefault ? '本地使用' : '已连接账号'}</dd>
          </div>
          <div>
            <dt>账号 ID</dt>
            <dd className="settings-account-id">
              {user?.accountId || '账号标识读取失败，请重新登录'}
            </dd>
          </div>
        </dl>
      </section>
      {loginMethods.data?.passwordEnabled && (
        <section className="settings-detail-section" aria-labelledby="account-security-heading">
          <div className="settings-detail-heading">
            <h3 id="account-security-heading">登录安全</h3>
          </div>
          <div className="app-settings-row">
            <div className="app-settings-row-title">
              <strong>登录密码</strong>
              <small>使用至少 8 位的密码，避免与其他账号重复。</small>
            </div>
            <Button
              type="text"
              aria-expanded={editingPassword}
              aria-controls={editingPassword ? 'settings-password-form' : undefined}
              onClick={() => {
                form.resetFields();
                setEditingPassword((current) => !current);
              }}
              disabled={savingPassword}
            >
              {editingPassword ? '取消修改' : '修改密码'}
            </Button>
          </div>
          {editingPassword ? (
            <Form
              form={form}
              layout="vertical"
              className="app-settings-password"
              id="settings-password-form"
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
              <SaveButton htmlType="submit" loading={savingPassword}>
                保存密码
              </SaveButton>
            </Form>
          ) : null}
        </section>
      )}
      <AccountCredentialSetup />
      <AccountLoginMethods />
      <AccountWorkContexts />
      <footer className="settings-account-signout">
        <p className="settings-detail-help">退出此设备上的当前账号。</p>
        <ConfirmActionButton
          confirmTitle="退出当前账号？"
          confirmContent="退出此设备上的当前账号，继续使用时需要重新登录。"
          onConfirm={onLogout}
          icon={<LogOut size={15} aria-hidden />}
        >
          退出登录
        </ConfirmActionButton>
      </footer>
    </div>
  );
}

function AboutSettingsPanel() {
  return (
    <div className="settings-detail">
      <header className="settings-detail-intro">
        <h2>关于</h2>
        <p>产品信息、使用指南与版本更新。</p>
      </header>
      <section className="settings-identity settings-product" aria-label="产品信息">
        <img src="/keeco.png" alt="" aria-hidden="true" />
        <div>
          <strong>KeeCo</strong>
          {appVersion ? <span>版本 {appVersion}</span> : null}
        </div>
      </section>
      <section className="settings-detail-section" aria-labelledby="settings-resources-heading">
        <DesktopUpdateButton details />
        {!readHostBridge() && <Link to="/download">下载应用</Link>}
        <div className="settings-detail-heading">
          <h3 id="settings-resources-heading">了解与使用</h3>
        </div>
        <ul className="settings-resource-links">
          <li>
            <a href="/docs/app/" target="_blank" rel="noreferrer" aria-label="产品文档">
              <BookOpen size={20} aria-hidden />
              <span>
                <strong>产品文档</strong>
                <small>了解功能与使用方法</small>
              </span>
              <ExternalLink size={16} aria-hidden />
            </a>
          </li>
          <li>
            <a href="/docs/app/changelog" aria-label="更新记录">
              <History size={20} aria-hidden />
              <span>
                <strong>更新记录</strong>
                <small>查看新功能与近期改进</small>
              </span>
              <ChevronRight size={16} aria-hidden />
            </a>
          </li>
        </ul>
      </section>
      <footer className="settings-detail-legal">© {new Date().getFullYear()} KeeCo</footer>
    </div>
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
