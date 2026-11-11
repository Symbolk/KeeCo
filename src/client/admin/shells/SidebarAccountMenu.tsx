import { ManagementShellButton as ControlButton } from '@keeco/components/advanced/ManagementShellButton';
import { Dropdown, Modal, type MenuProps } from '@keeco/components/basic';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UNIFIED_LOGIN_PATH, type AuthUser } from '@keeco/shared/auth';
import { NameAvatar } from '@keeco/components/basic';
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
  onLeaveManagement?: () => void;
  leaveManagementBusy?: boolean;
}

/** Account actions stay separate from management scope and application navigation. */
export function SidebarAccountMenu({ user, onLogout }: SidebarAccountMenuProps) {
  const { t } = useTranslation();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const localOwner = user?.kind === 'local-owner';
  const userName =
    (localOwner ? user.deviceName : user?.name?.trim() || user?.email) ||
    t('settings.common.profile');
  const handleLogout = () => {
    setLogoutConfirmOpen(false);
    onLogout();
    window.location.replace(UNIFIED_LOGIN_PATH);
  };

  const menuItems: MenuProps['items'] = [
    {
      key: 'account',
      icon: <UserRound size={16} />,
      label: (
        <a
          href={localOwner ? '/profile/devices' : '/profile'}
          target="_blank"
          rel="noopener noreferrer"
        >
          {localOwner ? '我的设备' : '账号设置'}
        </a>
      )
    },
    ...(!localOwner
      ? [
          { type: 'divider' as const },
          { key: 'logout', icon: <LogOut size={16} />, label: t('auth.logout'), danger: true }
        ]
      : [])
  ];
  const onMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'logout') setLogoutConfirmOpen(true);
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
            fullText={Array.from(userName)[0] || ''}
            size={32}
          />
          <span className="admin-pro-account-name" title={userName}>
            {userName}
          </span>
          <ChevronDown size={14} aria-hidden />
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
