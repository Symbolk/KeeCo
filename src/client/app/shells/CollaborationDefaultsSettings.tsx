import { authApi } from '@keeco/shared/api';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { languageOptions, type LanguageCode } from '@keeco/shared/domain/i18n';
import {
  useCollaborationDefaultsQuery,
  useSelfExecutionModels,
  useUpdateCollaborationDefaults
} from '@keeco/shared/hooks';
import { NameAvatar } from '@keeco/components/basic';
import { AdvancedSettings, AppearanceSettings } from '@keeco/components/advanced';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Button, Form, Input, Select, message } from '@keeco/components/basic';
import {
  BookOpen,
  Bot,
  Check,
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
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AccountCredentialSetup } from '../../shared/auth/AccountCredentialSetup';
import { AccountWorkContexts } from '../../shared/auth/AccountWorkContexts';
import { useMessageAppendMode } from '../../shared/systemAppearance/messageAppendMode';
import DesktopStyleSettings from '../desktop/DesktopStyleSettings';
import {
  collaborationDefaultsFromWire,
  collaborationDefaultsToWire,
  collaborationThinkingLabels,
  readCollaborationDefaults,
  sameCollaborationDefaults,
  useCollaborationDefaults,
  writeCollaborationDefaults,
  type CollaborationDefaults,
  type CollaborationPermissionMode,
  type CollaborationSpeedMode,
  type CollaborationThinkingMode
} from '../pages/collaborationDefaults';
import { useAppSitePreferences } from '../sitePreferences';
import { useAppFrame } from './AppFrame';
import './CollaborationDefaultsSettings.css';
import { VoiceInputSettings } from './VoiceInputSettings';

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
                </form>
              )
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
                        <label key={option.value} className="settings-mode-option">
                          <option.icon size={20} aria-hidden />
                          <span>
                            <strong>
                              {option.label}
                              {'tag' in option ? <small>{option.tag}</small> : null}
                            </strong>
                            <span>{option.description}</span>
                            <small>{option.hint}</small>
                          </span>
                          <input
                            type="radio"
                            name="message-append-mode"
                            value={option.value}
                            aria-label={option.label}
                            checked={appendMode === option.value}
                            onChange={() => setAppendMode(option.value)}
                          />
                        </label>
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
    </main>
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
            <dt>角色</dt>
            <dd>{formatRoleSummary(user?.roles)}</dd>
          </div>
          <div>
            <dt>用户 ID</dt>
            <dd className="settings-account-id">{user?.id || '未分配'}</dd>
          </div>
        </dl>
      </section>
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
                    if (!value || getFieldValue('newPassword') === value) return Promise.resolve();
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
      </section>
      <AccountCredentialSetup />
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
