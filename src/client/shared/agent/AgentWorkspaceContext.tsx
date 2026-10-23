import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Button } from '@keeco/components/basic';
import { Bot, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction
} from 'react';
import { useNavigate } from 'react-router-dom';
import './AgentWorkspace.css';

export type AgentWorkspaceResponseLanguage = 'zh-CN' | 'en-US' | 'ja-JP' | 'auto';
export type AgentWorkspaceThinkingMode = 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type AgentWorkspaceChatRole = import('./messageRole').AgentChatRole;
export type AgentCollaborationStatus = 'idle' | 'running' | 'completed' | 'failed';
export type AgentProcessKind =
  | 'reasoning'
  | 'memory'
  | 'tool_call'
  | 'skill_call'
  | 'plugin_call'
  | 'workflow_call'
  | 'artifact_call';

export interface AgentProfile {
  name?: string;
  avatarUrl?: string;
  icon?: string;
  accent?: string;
}

export interface AttachedContextFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  content: string;
  previewUrl?: string;
}

export interface AgentProcessStep {
  id: string;
  kind: AgentProcessKind;
  title: string;
  /** User-readable explanation. Raw model reasoning and tool payloads never belong here. */
  detail?: string;
  status?: 'running' | 'done' | 'failed';
  durationMs?: number;
}

export interface ChatTurn {
  id: string;
  role: AgentWorkspaceChatRole;
  content: string;
  failed?: boolean;
  transient?: boolean;
  streaming?: boolean;
  requestId?: string;
  activity?: string;
  process?: AgentProcessStep[];
  attachments?: AttachedContextFile[];
}

export interface AgentCollaborationSnapshot {
  collaborationKey: string;
  turns: ChatTurn[];
  inputValue: string;
  selectedModelId: string;
  responseLanguage: AgentWorkspaceResponseLanguage;
  attachedFiles: AttachedContextFile[];
  activeConversationId?: string;
  draftCollaboration: boolean;
  thinkingMode: AgentWorkspaceThinkingMode;
  isSending: boolean;
  status: AgentCollaborationStatus;
  completedAway?: boolean;
  title?: string;
  lastMessage?: string;
  updatedAt: number;
}

export interface AgentWorkspaceSnapshot {
  agentId: string;
  agentName: string;
  agentProfile?: AgentProfile;
  activeCollaborationKey: string;
  lastActiveCollaborationKey?: string;
  collaborations: Record<string, AgentCollaborationSnapshot>;
  updatedAt: number;
}

interface AgentWorkspaceRegistry {
  workspaces: Record<string, AgentWorkspaceSnapshot>;
  setWorkspaces: Dispatch<SetStateAction<Record<string, AgentWorkspaceSnapshot>>>;
  panelVisible: boolean;
  setPanelVisible: Dispatch<SetStateAction<boolean>>;
  panelCollapsed: boolean;
  setPanelCollapsed: Dispatch<SetStateAction<boolean>>;
}

const AgentWorkspaceContext = createContext<AgentWorkspaceRegistry | null>(null);

export function compactAgentWorkspaces(
  workspaces: Record<string, AgentWorkspaceSnapshot>
): Record<string, AgentWorkspaceSnapshot> {
  // The workspace registry is a presentation cache, not a model-governance
  // boundary. Preserve complete messages, reasoning, files, and collaborations.
  return { ...workspaces };
}

export function AgentWorkspaceProvider({ children }: { children: ReactNode }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [workspaces, setRawWorkspaces] = useState<Record<string, AgentWorkspaceSnapshot>>({});
  const [panelVisible, setPanelVisible] = useState(true);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const setWorkspaces = useCallback<
    Dispatch<SetStateAction<Record<string, AgentWorkspaceSnapshot>>>
  >((action) => {
    setRawWorkspaces((current) => {
      const next = typeof action === 'function' ? action(current) : action;
      return compactAgentWorkspaces(next);
    });
  }, []);
  const value = useMemo(
    () => ({
      workspaces,
      setWorkspaces,
      panelVisible,
      setPanelVisible,
      panelCollapsed,
      setPanelCollapsed
    }),
    [panelCollapsed, panelVisible, setWorkspaces, workspaces]
  );

  return <AgentWorkspaceContext.Provider value={value}>{children}</AgentWorkspaceContext.Provider>;
}

export function useAgentWorkspaces(): AgentWorkspaceRegistry {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const context = useContext(AgentWorkspaceContext);
  const [fallbackWorkspaces, setRawFallbackWorkspaces] = useState<
    Record<string, AgentWorkspaceSnapshot>
  >({});
  const [fallbackVisible, setFallbackVisible] = useState(true);
  const [fallbackCollapsed, setFallbackCollapsed] = useState(false);
  const setFallbackWorkspaces = useCallback<
    Dispatch<SetStateAction<Record<string, AgentWorkspaceSnapshot>>>
  >((action) => {
    setRawFallbackWorkspaces((current) => {
      const next = typeof action === 'function' ? action(current) : action;
      return compactAgentWorkspaces(next);
    });
  }, []);
  return (
    context ?? {
      workspaces: fallbackWorkspaces,
      setWorkspaces: setFallbackWorkspaces,
      panelVisible: fallbackVisible,
      setPanelVisible: setFallbackVisible,
      panelCollapsed: fallbackCollapsed,
      setPanelCollapsed: setFallbackCollapsed
    }
  );
}

export function workspaceCollaborations(workspace: AgentWorkspaceSnapshot) {
  return Object.values(workspace.collaborations).sort(
    (left, right) => right.updatedAt - left.updatedAt
  );
}

export function workspaceIsRunning(workspace: AgentWorkspaceSnapshot) {
  return workspaceCollaborations(workspace).some(
    (collaboration) => collaboration.isSending || collaboration.status === 'running'
  );
}

export function workspaceHasCompletedAway(workspace: AgentWorkspaceSnapshot) {
  return workspaceCollaborations(workspace).some((collaboration) => collaboration.completedAway);
}

export function workspaceLastCollaboration(workspace: AgentWorkspaceSnapshot) {
  const preferred =
    workspace.collaborations[workspace.activeCollaborationKey] ||
    (workspace.lastActiveCollaborationKey
      ? workspace.collaborations[workspace.lastActiveCollaborationKey]
      : undefined);
  return preferred ?? workspaceCollaborations(workspace)[0];
}

export function collaborationPreview(collaboration: AgentCollaborationSnapshot) {
  const lastTurn = [...collaboration.turns].reverse().find((turn) => turn.content.trim());
  if (collaboration.isSending) return '正在响应';
  if (collaboration.completedAway) return '已完成，待查看';
  if (collaboration.lastMessage) return collaboration.lastMessage;
  if (lastTurn?.content) return lastTurn.content;
  return collaboration.draftCollaboration ? '新对话草稿' : '已打开';
}

function GlobalWorkspaceAvatar({ workspace }: { workspace: AgentWorkspaceSnapshot }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span
      className="agent-workspace-avatar"
      style={
        workspace.agentProfile?.accent
          ? ({ '--agent-avatar-accent': workspace.agentProfile.accent } as CSSProperties)
          : undefined
      }
    >
      {workspace.agentProfile?.avatarUrl ? (
        <img src={workspace.agentProfile.avatarUrl} alt="" />
      ) : (
        <Bot size={15} />
      )}
    </span>
  );
}

export function AgentWorkspaceDock({ hidden = false }: { hidden?: boolean }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const navigate = useNavigate();
  const { workspaces, panelVisible, panelCollapsed, setPanelVisible, setPanelCollapsed } =
    useAgentWorkspaces();
  const openWorkspaces = useMemo(
    () => Object.values(workspaces).sort((left, right) => right.updatedAt - left.updatedAt),
    [workspaces]
  );

  if (hidden || openWorkspaces.length === 0) return null;

  if (!panelVisible) {
    return (
      <ControlButton
        className="agent-workspace-reopen agent-workspace-reopen-global"
        htmlType="button"
        onClick={() => {
          setPanelVisible(true);
          setPanelCollapsed(false);
        }}
      >
        <Bot size={16} />
        <span>{openWorkspaces.length}</span>
      </ControlButton>
    );
  }

  return (
    <aside
      className={`agent-workspace-panel agent-workspace-panel-global${
        panelCollapsed ? ' agent-workspace-panel-collapsed' : ''
      }`}
      aria-label={interfaceCopy('运行中的智能体')}
    >
      <div className="agent-workspace-head">
        {!panelCollapsed && (
          <span>
            <strong>{interfaceCopy('智能体')}</strong>
            <small>
              {openWorkspaces.length}
              {interfaceCopy(' 个已打开')}
            </small>
          </span>
        )}
        <div>
          <Button
            aria-label={
              panelCollapsed ? interfaceCopy('展开智能体列表') : interfaceCopy('折叠智能体列表')
            }
            className="agent-workspace-icon-button"
            icon={panelCollapsed ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            size="small"
            type="text"
            onClick={() => setPanelCollapsed((collapsed) => !collapsed)}
          />
          {!panelCollapsed && (
            <Button
              aria-label={interfaceCopy('关闭智能体列表')}
              className="agent-workspace-icon-button"
              icon={<X size={15} />}
              size="small"
              type="text"
              onClick={() => setPanelVisible(false)}
            />
          )}
        </div>
      </div>
      <div className="agent-workspace-list">
        {openWorkspaces.map((workspace) => {
          const running = workspaceIsRunning(workspace);
          const completedAway = workspaceHasCompletedAway(workspace);
          const lastCollaboration = workspaceLastCollaboration(workspace);
          return (
            <ControlButton
              className={`agent-workspace-item${running ? ' agent-workspace-item-running' : ''}${
                completedAway ? ' agent-workspace-item-completed-away' : ''
              }`}
              key={workspace.agentId}
              htmlType="button"
              onClick={() => navigate(`/agent?id=${encodeURIComponent(workspace.agentId)}`)}
            >
              <GlobalWorkspaceAvatar workspace={workspace} />
              {!panelCollapsed && (
                <span>
                  <b>{workspace.agentName}</b>
                  <small>
                    {running
                      ? interfaceCopy('正在执行')
                      : completedAway
                        ? interfaceCopy('已完成，待查看')
                        : lastCollaboration
                          ? collaborationPreview(lastCollaboration)
                          : interfaceCopy('已打开')}
                  </small>
                </span>
              )}
              {(running || completedAway) && (
                <i aria-label={running ? interfaceCopy('正在执行') : interfaceCopy('已完成')} />
              )}
            </ControlButton>
          );
        })}
      </div>
    </aside>
  );
}
