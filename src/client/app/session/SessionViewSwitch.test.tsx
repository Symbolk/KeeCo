import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SessionViewSwitch } from './SessionViewSwitch';

describe('SessionViewSwitch', () => {
  it('opens the workspace using the existing callback', () => {
    const onWorkspace = vi.fn();
    const onConversation = vi.fn();
    render(
      <SessionViewSwitch
        workspaceActive={false}
        onConversation={onConversation}
        onWorkspace={onWorkspace}
      />
    );
    const workspace = screen.getByRole('button', { name: '打开工作区' });
    expect(screen.queryByRole('button', { name: '对话' })).toBeNull();
    fireEvent.click(workspace);
    expect(onWorkspace).toHaveBeenCalledTimes(1);
    expect(onConversation).not.toHaveBeenCalled();
  });

  it('switches back to the conversation when the workspace is active', () => {
    const onWorkspace = vi.fn();
    const onConversation = vi.fn();
    render(
      <SessionViewSwitch
        workspaceActive
        onConversation={onConversation}
        onWorkspace={onWorkspace}
      />
    );
    const conversation = screen.getByRole('button', { name: '对话' }) as HTMLButtonElement;
    expect(screen.queryByRole('button', { name: '打开工作区' })).toBeNull();
    fireEvent.click(conversation);
    expect(onConversation).toHaveBeenCalledTimes(1);
    expect(onWorkspace).not.toHaveBeenCalled();
  });
});
