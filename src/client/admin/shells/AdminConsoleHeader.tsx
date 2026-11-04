import { useContext } from 'react';
import { Link } from 'react-router-dom';
import { Button, Dropdown } from '@keeco/components/basic';
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { resolveBrandingAsset, useBranding } from '@keeco/shared/branding';
import {
  ManagementScopeContext,
  ManagementToolbarContext
} from '../../shared/auth/ManagementScopeContext';
import { SidebarAccountMenu } from './SidebarAccountMenu';
import type { AdminConsoleLayoutProps } from './AdminConsoleLayout';

type HeaderProps = Pick<
  AdminConsoleLayoutProps,
  'rootLabel' | 'surface' | 'account' | 'returnLink'
> & {
  expanded: boolean;
  toggleNavigation: () => void;
  overviewHref: string;
  docsHref: string;
};
export function AdminConsoleHeader({
  rootLabel,
  surface,
  account,
  returnLink,
  expanded,
  toggleNavigation,
  overviewHref,
  docsHref
}: HeaderProps) {
  const { profile: branding } = useBranding();
  const scope = useContext(ManagementScopeContext);
  const toolbar = useContext(ManagementToolbarContext);
  return (
    <header className="console-global-header">
      <Button
        type="text"
        aria-label="管理导航"
        aria-expanded={expanded}
        onClick={toggleNavigation}
        icon={expanded ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
      />
      <Link className="console-brand" to={overviewHref}>
        <img src={resolveBrandingAsset(branding, 'logo_mark')} alt="" />
        <strong>{branding.productName}</strong>
      </Link>
      <span className="console-surface-name">{rootLabel}</span>
      <div className="console-account-tools">
        {toolbar && (
          <div className="console-scope-control">
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'home', label: <Link to="/">返回首页</Link> },
                  {
                    key: 'switch',
                    label: '退出管理 / 切换范围',
                    onClick: () => void toolbar.leave(),
                    disabled: toolbar.busy
                  }
                ]
              }}
            >
              <Button
                type="text"
                loading={toolbar.busy}
                aria-label={'当前管理范围：' + toolbar.name}
              >
                <span>{toolbar.name}</span>
                <ChevronDown size={14} aria-hidden />
              </Button>
            </Dropdown>
            {toolbar.error && <span role="alert">{toolbar.error}</span>}
          </div>
        )}
        {returnLink && (
          <Link className="console-return" to={returnLink.to}>
            {returnLink.label}
          </Link>
        )}
        <SidebarAccountMenu
          user={account.user}
          onLogout={account.onLogout}
          surfaceNavigation={{
            current: surface,
            showAdmin: Boolean(scope?.hasEnterprise),
            showPlatform: Boolean(scope?.hasPlatform),
            docsHref
          }}
        />
      </div>
    </header>
  );
}
