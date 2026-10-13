import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { applicationCatalog } from '../../shared/applications/catalog';
import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { App, Dropdown, Modal, type MenuProps } from '@keeco/components/basic';
import { BookOpen, Building2, LogOut, PanelsTopLeft, UserRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  loginCandidateKey,
  loginSurfacePath,
  readLoginContexts,
  UNIFIED_LOGIN_PATH,
  useAuth,
  type AuthUser
} from '@keeco/shared/auth';
import { NameAvatar } from '@keeco/components/basic';
import {
  getProductSurfaceLabel,
  type ProductSurfaceNavigationKey
} from '@keeco/components/advanced';

export interface SidebarAccountSurfaceNavigation {
  /** Console this menu lives in; that surface's own entry is omitted. */
  current: 'admin' | 'platform';
  showAdmin: boolean;
  showPlatform: boolean;
  docsHref: string;
}

export interface SidebarAccountMenuProps {
  user: AuthUser | null;
  onLogout: () => void;
  surfaceNavigation: SidebarAccountSurfaceNavigation;
}

/**
 * Pro-style header account entry: avatar + name in the top-right. The dropdown
 * carries the product-surface links (home / consoles / docs), the multi-tenant
 * access switcher when present, and logout — nothing else.
 */
export function SidebarAccountMenu({ user, onLogout, surfaceNavigation }: SidebarAccountMenuProps) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const { activateLogin } = useAuth();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [switchingContextKey, setSwitchingContextKey] = useState<string | null>(null);

  const locale = i18n.resolvedLanguage || i18n.language;
  const userName = user?.name?.trim() || user?.email || t('settings.common.profile');
  const availableContexts = useMemo(() => {
    const seen = new Set<string>();
    return readLoginContexts().filter((candidate) => {
      if (!candidate.tenantId || candidate.tenantId === (user?.tenantId ?? '')) return false;
      if (seen.has(candidate.tenantId)) return false;
      seen.add(candidate.tenantId);
      return true;
    });
  }, [user?.tenantId]);

  const switchAccessContext = async (candidate: (typeof availableContexts)[number]) => {
    const candidateKey = loginCandidateKey(candidate);
    setSwitchingContextKey(candidateKey);
    try {
      await activateLogin(candidate.surface, candidate.tenantId);
      window.location.replace(loginSurfacePath(candidate.surface));
    } catch {
      message.error(t('auth.switchAccessFailed'));
      setSwitchingContextKey(null);
    }
  };

  const handleLogout = () => {
    setLogoutConfirmOpen(false);
    onLogout();
    window.location.replace(UNIFIED_LOGIN_PATH);
  };

  const menuItems = useMemo<MenuProps['items']>(() => {
    const surfaces: Array<{
      key: ProductSurfaceNavigationKey;
      href: string;
      icon: React.ReactNode;
    }> = [
      {
        key: 'app',
        href: '/',
        icon: <ApplicationGlyph icon={applicationCatalog.desktop.icon} size={16} />
      }
    ];
    if (surfaceNavigation.showAdmin && surfaceNavigation.current !== 'admin') {
      surfaces.push({ key: 'admin', href: '/tenant', icon: <Building2 size={16} /> });
    }
    if (surfaceNavigation.showPlatform && surfaceNavigation.current !== 'platform') {
      surfaces.push({ key: 'platform', href: '/center', icon: <PanelsTopLeft size={16} /> });
    }
    surfaces.push({
      key: 'docs',
      href: surfaceNavigation.docsHref,
      icon: <BookOpen size={16} />
    });

    const items: NonNullable<MenuProps['items']> = surfaces.map((surface) => ({
      key: `surface:${surface.key}`,
      icon: surface.icon,
      label: <a href={surface.href}>{getProductSurfaceLabel(locale, surface.key)}</a>
    }));

    if (availableContexts.length) {
      items.push({ type: 'divider' });
      items.push({
        type: 'group',
        label: t('auth.switchAccessGroup'),
        children: availableContexts.map((candidate) => {
          const candidateKey = loginCandidateKey(candidate);
          return {
            key: `ctx:${candidateKey}`,
            icon: accessContextIcon(candidate.surface),
            disabled: Boolean(switchingContextKey),
            label: candidate.tenantName || t(`auth.switchTo.${candidate.surface}`)
          };
        })
      });
    }

    items.push({ type: 'divider' });
    items.push({
      key: 'logout',
      icon: <LogOut size={16} />,
      label: t('auth.logout'),
      danger: true
    });

    return items;
  }, [availableContexts, locale, surfaceNavigation, switchingContextKey, t]);

  const onMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'logout') {
      setLogoutConfirmOpen(true);
      return;
    }
    if (key.startsWith('ctx:')) {
      const candidateKey = key.slice('ctx:'.length);
      const candidate = availableContexts.find(
        (entry) => loginCandidateKey(entry) === candidateKey
      );
      if (candidate) void switchAccessContext(candidate);
    }
  };

  return (
    <>
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        classNames={{ root: 'admin-pro-account-dropdown' }}
        menu={{
          items: menuItems,
          onClick: onMenuClick,
          selectable: false
        }}
      >
        <ControlButton
          htmlType="button"
          className="admin-pro-account-trigger"
          aria-label={t('sidebarAccount.openMenu', { name: userName })}
        >
          <NameAvatar
            aria-hidden="true"
            className="admin-pro-account-avatar"
            fullText={user?.name || user?.email || ''}
            size={28}
          />
          <span className="admin-pro-account-name" title={userName}>
            {userName}
          </span>
        </ControlButton>
      </Dropdown>

      <Modal
        title={t('auth.logout')}
        open={logoutConfirmOpen}
        okText={t('auth.logoutOk')}
        okType="danger"
        cancelText={t('auth.logoutCancel')}
        onOk={handleLogout}
        onCancel={() => setLogoutConfirmOpen(false)}
      >
        {t('auth.logoutConfirm')}
      </Modal>
    </>
  );
}

function accessContextIcon(surface: 'platform' | 'admin' | 'app') {
  if (surface === 'platform') return <PanelsTopLeft size={16} />;
  if (surface === 'admin') return <Building2 size={16} />;
  return <UserRound size={16} />;
}
