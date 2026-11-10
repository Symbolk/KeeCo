import { App as AntdApp } from 'antd';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentAccessLoading } from './agentCenterAccess';
import { createAgentLaunchContinuation } from './agentLaunchContinuation';

describe('AgentAccessLoading', () => {
  beforeEach(stubMatchMedia);

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('reuses the branded launch presentation without inventing unknown steps', () => {
    const { container } = render(
      <AntdApp>
        <AgentAccessLoading />
      </AntdApp>
    );

    expect(screen.getByRole('status', { name: '正在检查访问权限...' })).toBeTruthy();
    expect(container.querySelector('.agent-launch-progress')).toBeTruthy();
    expect(screen.queryByLabelText('智能体启动进度')).toBeNull();
  });

  it('continues on step three when access checking follows an agent-center launch', () => {
    render(
      <AntdApp>
        <AgentAccessLoading
          agentName="TL-Claw"
          continuation={createAgentLaunchContinuation('ta-claw', 'TL-Claw')}
          phase="access"
        />
      </AntdApp>
    );

    expect(screen.getByRole('status', { name: '正在检查访问权限...' })).toBeTruthy();
    const steps = screen.getByLabelText('智能体启动进度');
    expect(steps.querySelector('.ant-steps-item-process')?.textContent).toContain('进入智能体');
  });
});

function stubMatchMedia() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  );
}
