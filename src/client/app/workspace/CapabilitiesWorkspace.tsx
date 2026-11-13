import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { SidebarLink } from '@keeco/components/advanced/SidebarNavigation';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { capabilitySection, capabilitySections } from './capabilitySections';
import './CapabilitiesWorkspace.css';

export function CapabilitiesWorkspace({ children }: { children: ReactNode }) {
  useInterfaceLanguage();
  const location = useLocation();
  const selected = capabilitySection(location.pathname);
  return (
    <div className="capabilities-workspace">
      <aside className="capabilities-sidebar">
        <h2>{interfaceCopy('能力')}</h2>
        <nav aria-label={interfaceCopy('能力分类')}>
          {capabilitySections.map(({ key, label, icon: Icon }) => (
            <SidebarLink
              key={key}
              to={key === selected.key ? location : `/market/${key}`}
              aria-current={key === selected.key ? 'page' : undefined}
            >
              <Icon size={24} aria-hidden />
              <span>{interfaceCopy(label)}</span>
            </SidebarLink>
          ))}
        </nav>
      </aside>
      <div className="capabilities-content">{children}</div>
    </div>
  );
}
