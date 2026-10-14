import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Bookmark, Files, FileDiff, GitBranch, Target, Users } from 'lucide-react';
import { sessionToolNames, type SessionTool } from './useSessionTabs';
import './SessionTabs.css';
import { OfficeStartTab } from '../workspace/OfficeStartTab';

const toolIcons = {
  artifacts: Files,
  changes: FileDiff,
  highlights: Bookmark,
  goals: Target,
  participants: Users,
  fork: GitBranch
};
export { WorkspaceNewTabButton as SessionNewTabButton } from '../workspace/WorkspaceNewTabButton';

export function SessionTabStart({
  hasSession,
  personalCompanion,
  office = false,
  onOpen
}: {
  hasSession: boolean;
  personalCompanion?: boolean;
  office?: boolean;
  onOpen: (tool: SessionTool) => void;
}) {
  const tools: SessionTool[] = hasSession
    ? [
        'artifacts',
        'changes',
        'highlights',
        'goals',
        'fork',
        ...(!personalCompanion ? ['participants' as const] : [])
      ]
    : ['artifacts', 'changes'];
  return (
    <div className="sess-tab-start">
      <span className="sess-tab-start-mark">
        <Files size={26} />
      </span>
      <h2>与对话一起工作</h2>
      <p>在标签页中查看文件、核对产物，随时回到对话继续协作。</p>
      <div className="sess-tab-tools">
        {tools.map((tool) => {
          const Icon = toolIcons[tool];
          return (
            <ControlButton htmlType="button" key={tool} onClick={() => onOpen(tool)}>
              <Icon size={18} />
              <span>{sessionToolNames[tool]}</span>
            </ControlButton>
          );
        })}
      </div>
      {office && <OfficeStartTab />}
    </div>
  );
}

export { WorkspaceTabs as SessionTabs } from '../workspace/WorkspaceTabs';
