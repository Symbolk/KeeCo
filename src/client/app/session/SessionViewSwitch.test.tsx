import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SessionViewSwitch } from './SessionViewSwitch';

/** The phone 对话｜工作区 switch is presentation only: it reflects the live
 *  workspace state and hands the switch to the SAME session tab state — the
 *  active view is disabled (no redundant remount trigger) and the inactive
 *  view reports the pending action. The active label carries the shared
 *  exact-text-width underline, never a pill or fill. */
describe('SessionViewSwitch', () => {
  it('marks the conversation view active and only enables switching away', () => {
    const onWorkspace = vi.fn();
    const onConversation = vi.fn();
    render(
      <SessionViewSwitch
        conversationActive
        workspaceActive={false}
        onConversation={onConversation}
        onWorkspace={onWorkspace}
      />
    );
    const conversation = screen.getByRole('button', { name: '对话' }) as HTMLButtonElement;
    const workspace = screen.getByRole('button', { name: '工作区' }) as HTMLButtonElement;
    expect(conversation.getAttribute('aria-pressed')).toBe('true');
    expect(workspace.getAttribute('aria-pressed')).toBe('false');
    expect(conversation.disabled).toBe(true);
    expect(workspace.disabled).toBe(false);
    expect(screen.getByRole('group', { name: '会话视图' })).toBeTruthy();
    expect(
      conversation.querySelector('.workspace-underline-label[data-active="true"]')
    ).toBeTruthy();
    expect(workspace.querySelector('.workspace-underline-label[data-active="true"]')).toBeNull();
    fireEvent.click(workspace);
    expect(onWorkspace).toHaveBeenCalledTimes(1);
    expect(onConversation).not.toHaveBeenCalled();
  });

  it('switches back to the conversation when the workspace is active', () => {
    const onWorkspace = vi.fn();
    const onConversation = vi.fn();
    render(
      <SessionViewSwitch
        conversationActive={false}
        workspaceActive
        onConversation={onConversation}
        onWorkspace={onWorkspace}
      />
    );
    const conversation = screen.getByRole('button', { name: '对话' }) as HTMLButtonElement;
    const workspace = screen.getByRole('button', { name: '工作区' }) as HTMLButtonElement;
    expect(workspace.disabled).toBe(true);
    expect(conversation.disabled).toBe(false);
    fireEvent.click(conversation);
    expect(onConversation).toHaveBeenCalledTimes(1);
    expect(onWorkspace).not.toHaveBeenCalled();
  });
});
