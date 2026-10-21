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
  onWhiteboard
}: {
  hasSession: boolean;
  personalCompanion?: boolean;
  onOpen: (tool: SessionTool) => void;
  onOpenFile: () => void;
  onWhiteboard?: (create: boolean) => void;
}) {
  return (
    <section className="sess-tab-start" aria-label="标签页首页">
      <nav className="sess-tab-start-content" aria-label="工具快捷入口">
        <div className="sess-tab-start-grid">
          {onWhiteboard && <><Button type="text" onClick={() => onWhiteboard(true)}><span>新建白板</span></Button><Button type="text" onClick={() => onWhiteboard(false)}><span>打开白板</span></Button></>}
          <Button type="text" onClick={() => onOpen('changes')}>
            <FileDiff size={18} aria-hidden />
            <span>变更</span>
          </Button>
          <Button type="text" onClick={() => onOpen('browser')}>
            <Globe size={18} aria-hidden />
            <span>浏览器</span>
          </Button>
          <Button type="text" onClick={onOpenFile}>
            <FolderOpen size={18} aria-hidden />
            <span>打开文档</span>
          </Button>
          <Button type="text" onClick={() => onOpen('computer')}>
            <Monitor size={18} aria-hidden />
            <span>电脑操作</span>
          </Button>
          <Button type="text" disabled={!hasSession} onClick={() => onOpen('goals')}>
            <Target size={18} aria-hidden />
            <span>目标与续行</span>
          </Button>
          <Button type="text" disabled={!hasSession} onClick={() => onOpen('fork')}>
            <Split size={18} aria-hidden />
            <span>会话分支</span>
          </Button>
          {!personalCompanion ? (
            <Button type="text" disabled={!hasSession} onClick={() => onOpen('participants')}>
              <Users size={18} aria-hidden />
              <span>参与与权限</span>
            </Button>
          ) : null}
        </div>
      </nav>
    </section>
  );
}

export { WorkspaceTabs as SessionTabs } from '../workspace/WorkspaceTabs';
