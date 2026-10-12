import { readStyles } from '../../shared/test/readStyles';
import { resolve } from 'node:path';
import { App as AntdApp } from 'antd';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentLaunchStage } from './AgentLaunchStage';

const launchProgressStyles = readStyles(
  resolve(
    __dirname,
    '../../components/advanced/styles/presets/app/components/AgentLaunchProgress.css'
  )
);

describe('AgentLaunchStage', () => {
  beforeEach(stubMatchMedia);

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders a settled warning on step three without claiming work is still busy', () => {
    render(
      <AntdApp>
        <AgentLaunchStage
          agentName="TL-Claw"
          title="TL-Claw 入口暂不可用"
          description="运行实例已启动，但尚未返回可访问地址。"
          currentStep={2}
          status="error"
          tone="warning"
          busy={false}
        />
      </AntdApp>
    );

    const region = screen.getByRole('region', { name: 'TL-Claw 启动状态' });
    expect(region.getAttribute('aria-busy')).toBe('false');
    expect(region.querySelector('.agent-launch-progress-warning')).toBeTruthy();
    expect(screen.getByLabelText('智能体启动进度').textContent).toContain('进入智能体');
    expect(launchProgressStyles).toMatch(
      /\.agent-launch-progress-warning\s+\.ant-steps-item:nth-child\(2\)\s+\.ant-steps-item-tail::after\s*\{[^}]*--app-warning/s
    );
  });

  it('keeps details and actions inside the same centered launch region', () => {
    render(
      <AntdApp>
        <AgentLaunchStage
          agentName="ArtifactTrace"
          title="ArtifactTrace 启动失败"
          status="error"
          tone="error"
          detail={<span role="alert">运行服务暂不可用</span>}
          actions={<button type="button">重新尝试</button>}
        />
      </AntdApp>
    );

    const region = screen.getByRole('region', { name: 'ArtifactTrace 启动状态' });
    expect(region.contains(screen.getByRole('alert'))).toBe(true);
    expect(region.contains(screen.getByRole('button', { name: '重新尝试' }))).toBe(true);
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
