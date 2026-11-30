import { ColorInput } from '@keeco/components/basic/SpecialFields';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TranslationOutlined } from '@ant-design/icons';
import {
  Badge,
  Button,
  Descriptions,
  Modal,
  Popover,
  Segmented,
  Select,
  Space,
  Typography
} from '@keeco/components/basic/index';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  FileText,
  LogOut,
  Palette,
  Settings,
  ShieldCheck,
  UserCircle
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageCode } from '@keeco/shared/i18n';
import { languageOptions } from '@keeco/shared/i18n';
import {
  defaultThemePalette,
  themeColorRoles,
  themeOptions,
  type ThemeColorRole,
  type ThemeMode,
  type ThemePalette
} from '@keeco/shared/theme';

const { Text } = Typography;
type SettingsPanel = 'menu' | 'appearance' | 'site';

export interface ShellSettingsProps {
  appScope: string;
  language: LanguageCode;
  themeMode: ThemeMode;
  tenantLabel: string;
  /** 可选：当前租户标识，会在设置弹层顶部账户区显示，避免在 Sider 上额外占位。 */
  tenantCode?: string;
  version?: string;
  themePalette?: ThemePalette;
  onLanguageChange: (language: LanguageCode) => void;
  onThemeChange: (theme: ThemeMode) => void;
  onThemePaletteChange?: (themePalette: ThemePalette) => void;
  /**
   * 渲染形态：
   * - 'sider' 嵌入到深色 Sider 底部（admin 端使用）
   * - 'floating' 浮动按钮（应用使用，默认）
   */
  variant?: 'sider' | 'floating';
  /** 退出登录回调；提供时会在菜单底部渲染「退出登录」子菜单项，点击弹确认。 */
  onLogout?: () => void;
  /** 打开真实设置页面；提供时不再渲染弹层设置菜单。 */
  onOpenSettings?: () => void;
}

export function ShellSettings({
  appScope,
  language,
  themeMode,
  tenantLabel,
  tenantCode,
  version = 'v0.1.0',
  themePalette = defaultThemePalette,
  onLanguageChange,
  onThemeChange,
  onThemePaletteChange,
  variant = 'floating',
  onLogout,
  onOpenSettings
}: ShellSettingsProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<SettingsPanel>('menu');
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const settingsAriaLabel = t('shell.settingsAria');

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setPanel('menu');
    }
  };

  const handleLogoutClick = () => {
    setOpen(false);
    setPanel('menu');
    setLogoutConfirmOpen(true);
  };

  const handleLogoutConfirm = () => {
    setLogoutConfirmOpen(false);
    onLogout?.();
  };

  const handleLogoutCancel = () => {
    setLogoutConfirmOpen(false);
  };

  const handleSettingsClick = () => {
    setOpen(false);
    setPanel('menu');
    onOpenSettings?.();
  };

  const handleThemeColorChange = (role: ThemeColorRole, color: string) => {
    onThemePaletteChange?.({ ...themePalette, [role]: color });
  };

  const renderMenuRow = (
    icon: ReactNode,
    label: string,
    description: string,
    onClick?: () => void
  ) => {
    const innerContent = (
      <>
        <span className="shell-menu-icon">{icon}</span>
        <span className="shell-menu-copy">
          <span className="shell-menu-label">{label}</span>
          <span className="shell-menu-description">{description}</span>
        </span>
        {onClick && <ChevronRight className="shell-menu-chevron" size={16} />}
      </>
    );

    if (!onClick) {
      return <div className="shell-menu-row shell-menu-row-static">{innerContent}</div>;
    }

    return (
      <ControlButton type="text" htmlType="button" className="shell-menu-row" onClick={onClick}>
        {innerContent}
      </ControlButton>
    );
  };

  const menuContent = (
    <div className="shell-menu-card">
      <section className="shell-account-block">
        <span className="shell-account-avatar">
          <UserCircle size={20} />
        </span>
        <span className="shell-menu-copy">
          <span className="shell-menu-label">{tenantLabel}</span>
          <span className="shell-menu-description">
            {tenantCode ? `${tenantCode} · ` : ''}
            {appScope} · {version}
          </span>
        </span>
      </section>

      <div className="shell-menu-list">
        {renderMenuRow(
          <Building2 size={17} />,
          t('shell.siteInfo'),
          t('shell.siteInfoDescription'),
          () => setPanel('site')
        )}
        {renderMenuRow(
          <Palette size={17} />,
          t('shell.appearance'),
          t('shell.appearanceDescription'),
          () => setPanel('appearance')
        )}
        {renderMenuRow(<FileText size={17} />, t('shell.docs'), t('shell.docsDescription'))}
        {renderMenuRow(
          <ShieldCheck size={17} />,
          t('shell.security'),
          t('shell.securityDescription')
        )}
      </div>

      {onLogout && (
        <div className="shell-menu-dev">
          <ControlButton
            type="text"
            htmlType="button"
            className="shell-menu-row shell-menu-row-danger"
            onClick={handleLogoutClick}
          >
            <span className="shell-menu-icon">
              <LogOut size={17} />
            </span>
            <span className="shell-menu-copy">
              <span className="shell-menu-label">{t('auth.logout')}</span>
            </span>
          </ControlButton>
        </div>
      )}
    </div>
  );

  const appearanceContent = (
    <div className="shell-menu-card">
      <ControlButton
        type="text"
        htmlType="button"
        className="shell-menu-back"
        onClick={() => setPanel('menu')}
      >
        <ChevronLeft size={16} />
        <span>{t('shell.appearance')}</span>
      </ControlButton>

      <section className="shell-control-group">
        <label className="shell-control-label">
          <Space>
            <TranslationOutlined />
            <Text strong>{t('common.language')}</Text>
          </Space>
          <Select value={language} options={languageOptions} onChange={onLanguageChange} />
        </label>
        <label className="shell-control-label">
          <Space>
            <Palette size={16} />
            <Text strong>{t('common.theme')}</Text>
          </Space>
          <Segmented
            block
            value={themeMode}
            onChange={(value) => onThemeChange(value as ThemeMode)}
            options={themeOptions.map((option) => ({
              label: t(option.labelKey),
              value: option.value
            }))}
          />
        </label>
        <div className="shell-control-label">
          <Space orientation="vertical" size={2}>
            <Text strong>{t('shell.themeColors')}</Text>
            <Text type="secondary">{t('shell.themeColorsDescription')}</Text>
          </Space>
          <div className="shell-color-grid">
            {themeColorRoles.map(({ role, labelKey }) => (
              <label className="shell-color-row" key={role}>
                <span className="shell-color-meta">
                  <span className="shell-color-title">{t(labelKey)}</span>
                  <span className="shell-color-code">{role}</span>
                </span>
                <ColorInput
                  value={themePalette[role]}
                  aria-label={t(labelKey)}
                  disabled={!onThemePaletteChange}
                  onChange={(event) => handleThemeColorChange(role, event)}
                />
                <span className="shell-color-value">{themePalette[role].toUpperCase()}</span>
              </label>
            ))}
          </div>
        </div>
      </section>
    </div>
  );

  const siteContent = (
    <div className="shell-menu-card">
      <ControlButton
        type="text"
        htmlType="button"
        className="shell-menu-back"
        onClick={() => setPanel('menu')}
      >
        <ChevronLeft size={16} />
        <span>{t('shell.siteInfo')}</span>
      </ControlButton>

      <Descriptions
        bordered
        size="small"
        column={1}
        items={[
          {
            key: 'tenant',
            label: t('common.tenant'),
            children: tenantLabel
          },
          ...(tenantCode
            ? [
                {
                  key: 'tenantCode',
                  label: t('admin.tenantCode'),
                  children: tenantCode
                }
              ]
            : []),
          {
            key: 'scope',
            label: t('shell.scope'),
            children: appScope
          },
          {
            key: 'version',
            label: t('shell.version'),
            children: version
          },
          {
            key: 'gateway',
            label: t('shell.gateway'),
            children: <Badge status="processing" text="OpenAI-Compatible" />
          }
        ]}
      />
    </div>
  );

  const contentMap: Record<SettingsPanel, ReactNode> = {
    menu: menuContent,
    appearance: appearanceContent,
    site: siteContent
  };

  if (onOpenSettings) {
    return (
      <>
        <div
          className={`shell-settings-actions${
            variant === 'sider' ? ' shell-settings-actions-inline' : ''
          }`}
        >
          <Button
            className={`shell-settings-button${variant === 'sider' ? ' shell-settings-inline' : ''}`}
            type="default"
            icon={<Settings size={18} />}
            aria-label={settingsAriaLabel}
            title={settingsAriaLabel}
            onClick={handleSettingsClick}
          >
            {t('shell.settings')}
          </Button>
          {onLogout && (
            <Button
              className={`shell-settings-button shell-settings-logout${
                variant === 'sider' ? ' shell-settings-inline' : ''
              }`}
              type="text"
              danger
              icon={<LogOut size={17} />}
              aria-label={t('auth.logout')}
              title={t('auth.logout')}
              onClick={handleLogoutClick}
            >
              {t('auth.logout')}
            </Button>
          )}
        </div>

        {onLogout && (
          <Modal
            title={t('auth.logout')}
            open={logoutConfirmOpen}
            okText={t('auth.logoutOk')}
            okType="danger"
            cancelText={t('auth.logoutCancel')}
            onOk={handleLogoutConfirm}
            onCancel={handleLogoutCancel}
          >
            {t('auth.logoutConfirm')}
          </Modal>
        )}
      </>
    );
  }

  return (
    <>
      <Popover
        trigger="click"
        placement="topLeft"
        open={open}
        onOpenChange={handleOpenChange}
        classNames={{ root: 'shell-settings-popover' }}
        content={contentMap[panel]}
        getPopupContainer={
          variant === 'sider'
            ? () => document.body
            : (triggerNode) => triggerNode.parentElement ?? document.body
        }
      >
        <Button
          className={`shell-settings-button${variant === 'sider' ? ' shell-settings-inline' : ''}`}
          type="default"
          icon={<Settings size={18} />}
          aria-label={settingsAriaLabel}
          title={settingsAriaLabel}
        >
          {t('shell.settings')}
        </Button>
      </Popover>

      {onLogout && (
        <Modal
          title={t('auth.logout')}
          open={logoutConfirmOpen}
          okText={t('auth.logoutOk')}
          okType="danger"
          cancelText={t('auth.logoutCancel')}
          onOk={handleLogoutConfirm}
          onCancel={handleLogoutCancel}
        >
          {t('auth.logoutConfirm')}
        </Modal>
      )}
    </>
  );
}

export interface SiteFooterProps {
  className?: string;
  version?: string;
  brandName?: string;
  rightsText?: string;
  tagline?: string;
  siteInfo?: string;
  icpText?: string;
  contactText?: string;
  aboutText?: string;
  links?: ReadonlyArray<{ readonly label: string; readonly href?: string }>;
}

export function SiteFooter({
  className = '',
  version = 'v0.1.0',
  brandName,
  rightsText,
  tagline,
  siteInfo,
  icpText,
  contactText,
  aboutText,
  links
}: SiteFooterProps) {
  const { t } = useTranslation();
  const footerLinks = links ?? [
    { label: t('shell.docs') },
    { label: t('shell.security') },
    { label: t('shell.privacy') }
  ];

  return (
    <footer className={`site-footer site-footer-platform ${className}`}>
      <div className="site-footer-top">
        <div className="site-footer-primary">
          <strong>{brandName ?? t('common.appName')}</strong>
          {tagline ? <span className="site-footer-tagline">{tagline}</span> : null}
          {siteInfo ? <span className="site-footer-site-info">{siteInfo}</span> : null}
        </div>

        <Space className="site-footer-links" wrap size={4}>
          <span className="site-footer-version">{version}</span>
          {footerLinks.map((link) =>
            link.href ? (
              <a key={link.label} href={link.href}>
                {link.label}
              </a>
            ) : (
              <span key={link.label}>{link.label}</span>
            )
          )}
        </Space>
      </div>

      <div className="site-footer-bottom">
        <span>
          © 2026 {brandName ?? t('common.appName')} · {rightsText ?? t('shell.rights')}
        </span>
        {icpText ? <span>{icpText}</span> : null}
        {contactText ? <span>{contactText}</span> : null}
        {aboutText ? <span>{aboutText}</span> : null}
      </div>
    </footer>
  );
}
