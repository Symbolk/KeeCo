/**
 * Phone session view switch (mobile navigation design, 2026-10-23): a pure
 * presentation control over the SAME session workspace state — “对话” is the
 * conversation (composer stays mounted, drafts untouched), “工作区” activates
 * the existing session tabs. Switching never unmounts the conversation, the
 * composer or the editors; it only reorders presentation. The active option
 * shares the workspace underline primitive: a straight underline exactly as
 * wide as its label — no pill, no fill, no border.
 */
export function SessionViewSwitch({
  conversationActive,
  workspaceActive,
  onConversation,
  onWorkspace
}: {
  conversationActive: boolean;
  workspaceActive: boolean;
  onConversation?: () => void;
  onWorkspace?: () => void;
}) {
  return (
    <div className="sess-view-switch" role="group" aria-label="会话视图">
      <button
        type="button"
        className="sess-view-switch-button"
        aria-pressed={conversationActive}
        disabled={conversationActive}
        onClick={onConversation}
      >
        <span
          className="workspace-underline-label"
          data-active={conversationActive ? 'true' : undefined}
        >
          对话
        </span>
      </button>
      <button
        type="button"
        className="sess-view-switch-button"
        aria-pressed={workspaceActive}
        disabled={workspaceActive}
        onClick={onWorkspace}
      >
        <span
          className="workspace-underline-label"
          data-active={workspaceActive ? 'true' : undefined}
        >
          工作区
        </span>
      </button>
    </div>
  );
}
