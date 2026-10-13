import type { OsStyle } from '../../shared/systemAppearance/preferences';
import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';

/** Common application chrome. Pages supply their title and actions through the toolbar slot. */
export function ApplicationTitlebar({
  osStyle = 'web',
  navigation,
  toolbarNavigation,
  logo,
  name,
  controls,
  toolbarRef,
  ...headerProps
}: ComponentPropsWithoutRef<'header'> & {
  osStyle?: OsStyle;
  navigation?: ReactNode;
  toolbarNavigation?: ReactNode;
  logo?: ReactNode;
  name: string;
  controls?: ReactNode;
  toolbarRef?: Ref<HTMLDivElement>;
}) {
  return (
    <header
      {...headerProps}
      data-window-style={osStyle}
      className={`desktop-window-titlebar ${headerProps.className ?? ''}`}
    >
      {navigation}
      <div className="desktop-window-identity" data-window-slot="application">
        {logo}
        <strong>{name}</strong>
      </div>
      <div className="desktop-window-toolbar" data-window-slot="toolbar">
        {toolbarNavigation && (
          <nav
            className="desktop-window-navigation"
            data-window-slot="navigation"
            aria-label="窗口页面导航"
          >
            {toolbarNavigation}
          </nav>
        )}
        <div
          className="desktop-window-page-toolbar"
          data-window-slot="page-toolbar"
          ref={toolbarRef}
        />
      </div>
      {controls}
    </header>
  );
}
