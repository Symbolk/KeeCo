import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import './DesktopWorkspace.css';

export interface ApplicationWindowProps extends Omit<ComponentPropsWithoutRef<'section'>, 'title'> {
  windowId: string;
  title: string;
  active: boolean;
  maximized?: boolean;
  minimized?: boolean;
  visible: boolean;
  mobile?: boolean;
  bounds: { x: number; y: number; width?: number; height?: number };
  stackOrder?: number;
  titlebar: ReactNode;
  resize?: ReactNode;
}
/** Routing, lifetime and persistence belong to the host; geometry and chrome belong here. */
export function ApplicationWindow({
  windowId,
  title,
  active,
  maximized,
  minimized,
  visible,
  mobile,
  bounds,
  stackOrder = 30,
  titlebar,
  resize,
  children,
  className,
  style,
  ...props
}: ApplicationWindowProps) {
  useInterfaceLanguage();
  return (
    <section
      {...props}
      data-window-id={windowId}
      tabIndex={-1}
      className={[
        'desktop-application-window',
        maximized && 'is-maximized',
        !active && 'is-background',
        className
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={interfaceCopy('{{v0}}窗口', { v0: title })}
      hidden={!visible}
      data-window-state={
        minimized ? 'minimized' : maximized ? 'maximized' : active ? 'active' : 'background'
      }
      style={{
        ...style,
        zIndex: stackOrder,
        translate: mobile || maximized ? undefined : `${bounds.x}px ${bounds.y}px`,
        ...(!mobile && !maximized && bounds.width
          ? {
              width: bounds.width,
              height: bounds.height,
              right: 'auto',
              bottom: 'auto',
              maxWidth: 'calc(100% - 24px)',
              maxHeight: 'calc(100% - 24px)'
            }
          : {})
      }}
    >
      {!mobile && !maximized && resize}
      {titlebar}
      <div className="desktop-window-content" inert={!active} aria-hidden={!active}>
        {children}
      </div>
    </section>
  );
}
