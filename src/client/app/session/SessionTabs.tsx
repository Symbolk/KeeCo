import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from '@keeco/components/basic';
import { FileDiff, FolderOpen, Globe, Monitor, Split, Target, Users } from 'lucide-react';
import { type SessionTool } from './useSessionTabs';
import './SessionTabs.css';

/** Shortcuts only: resources are loaded in their own tabs after the user opens them. */
export function SessionTabStart({
  hasSession,
  personalCompanion,
  onOpen,
  onOpenFile,
  onWhiteboard,
  children
}: {
  hasSession: boolean;
  personalCompanion?: boolean;
  onOpen: (tool: SessionTool) => void;
  onOpenFile: () => void;
  onWhiteboard?: (create: boolean) => void;
  children?: import('react').ReactNode;
}) {
  useInterfaceLanguage();
  return (
    <section className="sess-tab-start" aria-label={interfaceCopy('标签页首页')}>
      <nav className="sess-tab-start-content" aria-label={interfaceCopy('工具快捷入口')}>
        <div className="sess-tab-start-grid">
          {children}
          {onWhiteboard && (
            <>
              <Button type="text" onClick={() => onWhiteboard(true)}>
                <span>{interfaceCopy('新建白板')}</span>
              </Button>
              <Button type="text" onClick={() => onWhiteboard(false)}>
                <span>{interfaceCopy('打开白板')}</span>
              </Button>
            </>
          )}
          <Button type="text" onClick={() => onOpen('changes')}>
            <FileDiff size={18} aria-hidden />
            <span>{interfaceCopy('变更')}</span>
          </Button>
          <Button type="text" onClick={() => onOpen('browser')}>
            <Globe size={18} aria-hidden />
            <span>{interfaceCopy('浏览器')}</span>
          </Button>
          <Button type="text" onClick={onOpenFile}>
            <FolderOpen size={18} aria-hidden />
            <span>{interfaceCopy('打开文档')}</span>
          </Button>
          <Button type="text" onClick={() => onOpen('computer')}>
            <Monitor size={18} aria-hidden />
            <span>{interfaceCopy('电脑操作')}</span>
          </Button>
          {hasSession && (
            <Button type="text" onClick={() => onOpen('goals')}>
              <Target size={18} aria-hidden />
              <span>{interfaceCopy('目标与续行')}</span>
            </Button>
          )}
          {hasSession && (
            <Button type="text" onClick={() => onOpen('fork')}>
              <Split size={18} style={{ transform: 'rotate(90deg)' }} aria-hidden />
              <span>{interfaceCopy('会话分支')}</span>
            </Button>
          )}
          {hasSession && !personalCompanion ? (
            <Button type="text" onClick={() => onOpen('participants')}>
              <Users size={18} aria-hidden />
              <span>{interfaceCopy('参与与权限')}</span>
            </Button>
          ) : null}
        </div>
      </nav>
    </section>
  );
}

export { WorkspaceTabs as SessionTabs } from '../workspace/WorkspaceTabs';
