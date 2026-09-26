import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import CollaborationAgentPage from './CollaborationAgentPage';

vi.mock('@tlaic/shared/agent', () => ({
  OfficePreviewProvider: ({ children }: { children: unknown }) => children
}));
vi.mock('./AgentPage', () => ({
  default: function TestAgent() {
    const [value, setValue] = useState('');
    return (
      <div>
        普通协作
        <input
          aria-label="协作草稿"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
    );
  }
}));
vi.mock('./ConversionConversationPage', () => ({ default: () => <div>能力转化</div> }));
vi.mock('./AutomationConversationPage', () => ({ default: () => <div>自动任务创建</div> }));

function renderPurpose(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CollaborationAgentPage />
    </MemoryRouter>
  );
}

function LaunchNavigation() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/agent?cid=existing')}>同步协作地址</button>
      <button
        onClick={() => navigate('/agent?prompt=next', { state: { composerLaunchId: 'second' } })}
      >
        新的桌面提交
      </button>
    </>
  );
}

describe('CollaborationAgentPage', () => {
  it('preserves a draft during conversation URL updates and reinitializes only for a new desktop launch', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/agent', state: { composerLaunchId: 'first' } }]}>
        <LaunchNavigation />
        <CollaborationAgentPage />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByRole('textbox', { name: '协作草稿' }), {
      target: { value: '正在编辑' }
    });
    fireEvent.click(screen.getByRole('button', { name: '同步协作地址' }));
    expect((screen.getByRole('textbox', { name: '协作草稿' }) as HTMLInputElement).value).toBe(
      '正在编辑'
    );
    fireEvent.click(screen.getByRole('button', { name: '新的桌面提交' }));
    expect((screen.getByRole('textbox', { name: '协作草稿' }) as HTMLInputElement).value).toBe('');
  });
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
