import type { HTMLAttributes, ReactNode } from 'react';
import './EditorWorkspace.css';

function EditorWorkspaceRoot({ children }: { children: ReactNode }) {
  return (
    <div className="keeco-editor-workspace">
      <div className="keeco-editor-workspace-grid">{children}</div>
    </div>
  );
}
function Main({ children }: { children: ReactNode }) {
  return <section className="keeco-editor-workspace-main">{children}</section>;
}
function Toolbar({ children }: { children: ReactNode }) {
  return <header className="keeco-editor-workspace-toolbar">{children}</header>;
}
function Sidebar({ children, ...props }: Omit<HTMLAttributes<HTMLElement>, 'className' | 'style'>) {
  return (
    <aside {...props} className="keeco-editor-workspace-sidebar">
      {children}
    </aside>
  );
}
/** Reusable editor/sidebar layout, including the compact single-column reading order. */
export const EditorWorkspace = Object.assign(EditorWorkspaceRoot, { Main, Toolbar, Sidebar });
