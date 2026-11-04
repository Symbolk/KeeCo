import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { applicationCatalog } from '../../shared/applications/catalog';
import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { Dropdown, Modal, type MenuProps } from '@keeco/components/basic';
import { BookOpen, Building2, LogOut, PanelsTopLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UNIFIED_LOGIN_PATH, type AuthUser } from '@keeco/shared/auth';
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
 * carries home, granted consoles, documentation and logout.
 */
export function SidebarAccountMenu({ user, onLogout, surfaceNavigation }: SidebarAccountMenuProps) {
  const { t, i18n } = useTranslation();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const locale = i18n.resolvedLanguage || i18n.language;
  const userName = user?.name?.trim() || user?.email || t('settings.common.profile');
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

    items.push({ type: 'divider' });
    items.push({
      key: 'logout',
      icon: <LogOut size={16} />,
      label: t('auth.logout'),
      danger: true
    });

    return items;
  }, [locale, surfaceNavigation, t]);

  const onMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'logout') {
      setLogoutConfirmOpen(true);
      return;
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
