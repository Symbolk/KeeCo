import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ConversionConversationPage from './ConversionConversationPage';

const mocks = vi.hoisted(() => ({ agentPage: vi.fn() }));

vi.mock('@tlaic/shared/agent', () => ({
  OfficePreviewProvider: ({ children }: { children: unknown }) => children
}));

vi.mock('./AgentPage', () => ({
  default: (props: unknown) => {
    mocks.agentPage(props);
    return <div>转化协作页</div>;
  }
}));

function renderRoute(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<ConversionConversationPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ConversionConversationPage', () => {
  afterEach(() => {
    cleanup();
    mocks.agentPage.mockReset();
  });

  it('uses one generic conversion purpose without preselecting a product kind', () => {
    renderRoute('/?purpose=conversion');

    expect(screen.getByText('转化协作页')).toBeTruthy();
    const props = mocks.agentPage.mock.lastCall?.[0] as {
      routeCollaborationId?: string;
      preferredAgentId?: string;
      experience: {
        purpose: string;
        greeting: string;
        composerPlaceholder: string;
      };
    };
    expect(props.routeCollaborationId).toBeUndefined();
    expect(props.preferredAgentId).toBeUndefined();
    expect(props.experience.purpose).toBe('conversion');
    expect(props.experience.greeting).toContain('可复用能力');
    expect(props.experience.composerPlaceholder).not.toContain('技能');
  });

  it('uses the conversation-first experience as the conversion landing', () => {
    renderRoute('/?purpose=conversion');

    const props = mocks.agentPage.mock.lastCall?.[0] as {
      experience: {
        greeting: string;
        quickActions: Array<{ title: string }>;
      };
    };
    expect(props.experience.greeting).toBe('把来源能力转化成可复用能力');
    expect(props.experience.quickActions.map((action) => action.title)).toEqual([
      '网站转技能',
      '规范转技能',
      '脚本转插件'
    ]);
  });

  it('restores a conversion collaboration without inventing a second composer', () => {
    renderRoute('/?purpose=conversion&cid=collaboration-9');

    const props = mocks.agentPage.mock.lastCall?.[0] as {
      routeCollaborationId?: string;
      experience: { purpose: string };
    };
    expect(props.routeCollaborationId).toBe('collaboration-9');
    expect(props.experience.purpose).toBe('conversion');
  });
});
