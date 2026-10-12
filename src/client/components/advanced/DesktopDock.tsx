import type { ReactNode } from 'react';
import { Button } from '../basic/Controls';
import './DesktopWorkspace.css';

export interface DesktopDockItem {
  id: string;
  label: string;
  icon: ReactNode;
  running?: boolean;
  active?: boolean;
  onActivate: () => void;
}
export interface DesktopDockProps {
  items: readonly DesktopDockItem[];
  inert?: boolean;
  actions?: ReactNode;
  account?: ReactNode;
  overlays?: ReactNode;
}
/** The host supplies launch behavior; the component owns Dock structure and appearance. */
export function DesktopDock({
  items,
  inert = false,
  actions,
  account,
  overlays
}: DesktopDockProps) {
  return (
    <>
      <nav
        className="desktop-application-dock"
        aria-label="桌面应用栏"
        inert={inert}
        aria-hidden={inert}
      >
        <div id="keeco-desktop-dock-actions" className="desktop-dock-actions">
          {actions}
        </div>
        <div className="desktop-dock-separator" />
        {items.map((item) => (
          <Button
            key={item.id}
            aria-label={`打开${item.label}`}
            aria-pressed={item.active}
            className={item.running ? 'is-running' : ''}
            onClick={item.onActivate}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.running && <i aria-label="已打开" />}
          </Button>
        ))}
        <div id="keeco-desktop-dock-account" className="desktop-dock-account">
          {account}
        </div>
      </nav>
      <div
        id="keeco-desktop-dock-overlays"
        className="desktop-dock-overlays"
        inert={inert}
        aria-hidden={inert}
      >
        {overlays}
      </div>
    </>
  );
}
