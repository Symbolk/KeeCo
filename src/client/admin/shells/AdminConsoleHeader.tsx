import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { ManagementShellButton as Button } from '@keeco/components/advanced/ManagementShellButton';
import { useContext, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Dropdown } from '@keeco/components/basic';
import { Building2, ChevronDown, ChevronRight, HelpCircle, PanelLeftClose, X } from 'lucide-react';
import { resolveBrandingAsset, useBranding } from '@keeco/shared/branding';
import { ManagementToolbarContext } from '../../shared/auth/ManagementScopeContext';
import { SidebarAccountMenu } from './SidebarAccountMenu';
import type { AdminConsoleLayoutProps } from './AdminConsoleLayout';

export interface AdminBreadcrumbItem {
  label: string;
  to?: string;
}

type HeaderProps = Pick<AdminConsoleLayoutProps, 'rootLabel' | 'surface' | 'account'> & {
  compact: boolean;
  navigationRef: Ref<HTMLButtonElement>;
  navigationOpen: boolean;
  toggleNavigation: () => void;
  docsHref: string;
  breadcrumbs: AdminBreadcrumbItem[];
};

export function AdminConsoleHeader({
  rootLabel,
  surface,
  account,
  compact,
  navigationRef,
  navigationOpen,
  toggleNavigation,
  docsHref,
  breadcrumbs
}: HeaderProps) {
  const { profile: branding } = useBranding();
  const { t } = useTranslation();
  const brandName = branding.productShortName || branding.productName;
  const backToApp = t('settings.common.backToApp');
  return (
    <header className="console-global-header" data-navigation-open={navigationOpen || undefined}>
      {compact && (
        <Button
          type="text"
          ref={navigationRef}
          aria-label={navigationOpen ? '关闭导航' : '管理导航'}
          aria-expanded={navigationOpen}
          onClick={toggleNavigation}
          icon={navigationOpen ? <X size={18} /> : <PanelLeftClose size={18} />}
        />
      )}
      <div className="console-brand">
        <Link to="/" aria-label={`${brandName} · ${backToApp}`} title={backToApp}>
          <img src={resolveBrandingAsset(branding, 'logo_mark')} alt="" />
          <strong>{brandName}</strong>
        </Link>
        <span className="console-surface-name">{rootLabel}</span>
      </div>
      <nav className="console-breadcrumb" aria-label="当前位置">
        <ol>
          {breadcrumbs.map((item, index) => {
            const current = index === breadcrumbs.length - 1;
            return (
              <li key={`${item.label}-${index}`}>
                {index > 0 && <ChevronRight size={14} aria-hidden />}
                {current || !item.to ? (
                  <span aria-current={current ? 'page' : undefined}>{item.label}</span>
                ) : (
                  <Link to={item.to}>{item.label}</Link>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="console-account-tools">
        {surface === 'admin' && !compact && <ManagementScopeControl />}
        <a
          className="console-help"
          href={docsHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="帮助文档"
        >
          <HelpCircle size={20} aria-hidden />
          <span>帮助文档</span>
        </a>
        <SidebarAccountMenu {...account} />
      </div>
    </header>
  );
}

export function ManagementScopeControl() {
  const toolbar = useContext(ManagementToolbarContext);
  if (!toolbar) return null;
  return (
    <div className="console-scope-control">
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            {
              key: 'switch',
              label: '更换管理企业',
              onClick: () => void toolbar.leave(),
              disabled: toolbar.busy
            }
          ]
        }}
      >
        <Button type="text" loading={toolbar.busy} aria-label={'当前管理范围：' + toolbar.name}>
          <Building2 size={16} aria-hidden />
          <span>{toolbar.name}</span>
          <ChevronDown size={14} aria-hidden />
        </Button>
      </Dropdown>
      {toolbar.error && (
        <StatusNotice as="span" tone="error" role="alert">
          {toolbar.error}
        </StatusNotice>
      )}
    </div>
  );
}
