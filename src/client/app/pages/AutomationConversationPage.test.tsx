import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AutomationConversationPage from './AutomationConversationPage';

const mocks = vi.hoisted(() => ({ agentPage: vi.fn() }));

vi.mock('./AgentPage', () => ({
  default: (props: unknown) => {
    mocks.agentPage(props);
    return <div>自动化对话页</div>;
  }
}));

function renderRoute(path: string | { pathname: string; search?: string; state?: unknown }) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<AutomationConversationPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('AutomationConversationPage', () => {
  afterEach(() => {
    cleanup();
    mocks.agentPage.mockReset();
  });

  it('initializes a suggested conversation from navigation state', () => {
    renderRoute({
      pathname: '/',
      search: '?purpose=automation',
      state: { initialPrompt: '创建每日工作简报自动化' }
    });

    expect(screen.getByText('自动化对话页')).toBeTruthy();
    const props = mocks.agentPage.mock.lastCall?.[0] as {
      initialPrompt?: string;
      routeCollaborationId?: string;
      preferredAgentId?: string;
      experience: { purpose: string };
    };
    expect(props.initialPrompt).toContain('每日工作简报自动化');
    expect(props.routeCollaborationId).toBeUndefined();
    expect(props.preferredAgentId).toBeUndefined();
    expect(props.experience.purpose).toBe('automation');
  });

  it('restores a conversation from cid without a prompt query', () => {
    renderRoute('/?purpose=automation&cid=collaboration-1');

    const props = mocks.agentPage.mock.lastCall?.[0] as {
      initialPrompt?: string;
      routeCollaborationId?: string;
    };
    expect(props.initialPrompt).toBeUndefined();
    expect(props.routeCollaborationId).toBe('collaboration-1');
  });
});
