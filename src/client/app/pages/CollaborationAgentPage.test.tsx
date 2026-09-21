import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CollaborationAgentPage from './CollaborationAgentPage';

vi.mock('@tlaic/shared/agent', () => ({
  OfficePreviewProvider: ({ children }: { children: unknown }) => children
}));
vi.mock('./AgentPage', () => ({ default: () => <div>普通协作</div> }));
vi.mock('./ConversionConversationPage', () => ({ default: () => <div>能力转化</div> }));
vi.mock('./AutomationConversationPage', () => ({ default: () => <div>自动任务创建</div> }));

function renderPurpose(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CollaborationAgentPage />
    </MemoryRouter>
  );
}

describe('CollaborationAgentPage', () => {
  afterEach(cleanup);

  it.each([
    ['/', '普通协作'],
    ['/?purpose=conversion', '能力转化'],
    ['/?purpose=automation', '自动任务创建'],
    ['/?purpose=unknown', '普通协作']
  ])('selects the %s experience from purpose only', (path, label) => {
    renderPurpose(path);
    expect(screen.getByText(label)).toBeTruthy();
  });
});
