import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import type { ReactNode } from 'react';
import { ChevronRight, LayoutGrid, List, type LucideIcon } from 'lucide-react';
import './WorkspaceAppPanels.css';
import './ResourceExplorer.css';

export interface ExplorerSection<T extends string = string> {
  value: T;
  label: string;
  icon: LucideIcon;
  count?: number;
}

/** One stable frame for both desktop previews and expanded applications. */
export function ResourceExplorer<T extends string>({
  title,
  section,
  sections,
  onChange,
  compact = false,
  showNavigation = true,
  children,
  actions,
  path,
  footer,
  className = ''
}: {
  title: string;
  section: T;
  sections: ExplorerSection<T>[];
  onChange: (section: T) => void;
  compact?: boolean;
  showNavigation?: boolean;
  children: ReactNode;
  actions?: ReactNode;
  path?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const embedded = useDesktopWindow()?.embedded === true && !compact;
  const active = sections.find((item) => item.value === section);
  const Icon = active?.icon;
  return (
    <div
      className={`resource-explorer ${compact ? 'is-compact' : 'workspace-app-page'}${showNavigation ? '' : ' without-sidebar'} ${className}`}
    >
      {showNavigation && (
        <aside className="resource-sidebar">
          {!embedded && <div className="resource-sidebar-title">{title}</div>}
          <nav aria-label={`${title}分类`}>
            {sections.map((item) => (
              <ControlButton
                htmlType="button"
                key={item.value}
                aria-current={section === item.value ? 'page' : undefined}
                onClick={() => onChange(item.value)}
                title={item.label}
                aria-label={item.label}
              >
                <item.icon size={16} aria-hidden="true" />
                <span>{item.label}</span>
                {item.count !== undefined && <small>{item.count}</small>}
              </ControlButton>
            ))}
          </nav>
        </aside>
      )}
      <div className="resource-main">
        <WindowToolbar as="header" className="resource-toolbar" disabled={compact}>
          {(!embedded || path) && (
            <nav className="resource-path" aria-label={`${title}路径`}>
              {Icon && <Icon size={16} aria-hidden="true" />}
              <ControlButton
                htmlType="button"
                aria-label={(active?.label ?? title) + '，返回根目录'}
                onClick={() => onChange(section)}
              >
                {active?.label ?? title}
              </ControlButton>
              {path && (
                <>
                  <ChevronRight size={14} aria-hidden="true" />
                  {path}
                </>
              )}
            </nav>
          )}
          {actions && <div className="resource-actions">{actions}</div>}
        </WindowToolbar>
        <section className="resource-content" aria-label={`${title}内容`}>
          {children}
        </section>
        {footer && <footer className="resource-status">{footer}</footer>}
      </div>
    </div>
  );
}

export function ExplorerLayoutSwitch({
  value,
  onChange
}: {
  value: 'grid' | 'list';
  onChange: (value: 'grid' | 'list') => void;
}) {
  return (
    <div className="resource-layout-switch tm-option-switch" aria-label="显示方式">
      <ControlButton
        htmlType="button"
        aria-label="平铺视图"
        title="平铺视图"
        aria-pressed={value === 'grid'}
        onClick={() => onChange('grid')}
      >
        <LayoutGrid size={16} />
      </ControlButton>
      <ControlButton
        htmlType="button"
        aria-label="列表视图"
        title="列表视图"
        aria-pressed={value === 'list'}
        onClick={() => onChange('list')}
      >
        <List size={16} />
      </ControlButton>
    </div>
  );
}
