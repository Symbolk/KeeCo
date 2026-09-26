import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopHome from './DesktopHome';
import { desktopPreferencesKey } from '../../shared/systemAppearance/preferences';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  login: vi.fn(),
  tasks: vi.fn(),
  knowledge: vi.fn(),
  agents: vi.fn(),
  memory: vi.fn(),
  recent: vi.fn()
}));
vi.mock('@tlaic/shared/auth', () => ({
  useAuth: mocks.auth,
  useAuthChallenge: () => ({ requestLogin: mocks.login })
}));
vi.mock('@tlaic/shared/hooks', () => ({
  useMatters: mocks.tasks,
  useKnowledgeBases: mocks.knowledge,
  useAaasAgents: mocks.agents,
  useMemoryItems: mocks.memory,
  useCollaborationRuns: mocks.recent
}));
vi.mock('../../shared/api/asrStream', () => ({
  fetchAsrPreference: () => Promise.resolve({ mode: 'browser' })
}));
function Destination() {
  const location = useLocation();
  return (
    <output aria-label="协作交接">
      {JSON.stringify({ search: location.search, state: location.state })}
    </output>
  );
}
function setup() {
  return render(
    <AntApp>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<DesktopHome />} />
          <Route path="/agent" element={<Destination />} />
        </Routes>
      </MemoryRouter>
    </AntApp>
  );
}
const query = (data: unknown) => ({
  data,
  isSuccess: true,
  isLoading: false,
  error: null,
  refetch: vi.fn()
});
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  );
  mocks.auth.mockReturnValue({ status: 'authenticated', user: { name: '测试用户' } });
  mocks.tasks.mockReturnValue(query({ data: [] }));
  mocks.knowledge.mockReturnValue(query([]));
  mocks.agents.mockReturnValue(query([]));
  mocks.memory.mockReturnValue(query({ items: [] }));
  mocks.recent.mockReturnValue(query({ data: [] }));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('application desktop', () => {
  it('keeps an empty desktop free of empty resource cards and duplicate header navigation', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    setup();
    for (const name of ['系统概览', '知识库', '记忆', '进行中的任务', '最近工作']) {
      expect(screen.queryByRole('region', { name })).toBeNull();
    }
    expect(screen.queryByText('AI Workspace')).toBeNull();
    expect(screen.queryByRole('navigation', { name: '应用导航' })).toBeNull();
    expect(screen.getByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
  });
  it('folds, dismisses and restores desktop cards through their window controls', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    setup();
    const card = screen.getByRole('region', { name: '文件与资料' });
    fireEvent.click(within(card).getByRole('button', { name: '收起文件与资料卡片' }));
    expect(card.className).toContain('is-collapsed');
    fireEvent.click(within(card).getByRole('button', { name: '展开文件与资料卡片' }));
    expect(card.className).not.toContain('is-collapsed');
    fireEvent.click(within(card).getByRole('button', { name: '关闭文件与资料卡片' }));
    expect(screen.queryByRole('region', { name: '文件与资料' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '恢复桌面卡片' }));
    expect(screen.getByRole('region', { name: '文件与资料' })).toBeTruthy();
  });
  it.each(['windows', 'macos', 'android', 'ios'])('renders %s without host OS chrome', (style) => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: style }));
    if (style === 'android' || style === 'ios') {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ mobile: style }));
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
        style === 'ios' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS)' : 'Mozilla/5.0 (Linux; Android 15)'
      );
      vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({
          matches: true,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn()
        }))
      );
    }
    const { container } = setup();
    expect(screen.getByRole('main', { name: `${style} 桌面` })).toBeTruthy();
    expect(container.querySelector('[data-os-style]')?.getAttribute('data-os-style')).toBe(style);
    expect(screen.queryByRole('navigation', { name: /任务栏|Dock|系统菜单/ })).toBeNull();
    expect(screen.queryByLabelText('开始菜单')).toBeNull();
    expect(screen.getByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
  });
  it('passes the real composer draft and files to the existing collaboration flow', () => {
    const { container } = setup();
    const input = screen.getByRole('textbox', { name: '桌面消息输入' });
    fireEvent.change(input, { target: { value: '分析这份资料 & 给出建议' } });
    const file = new File(['test'], 'research.txt', { type: 'text/plain' });
    const picker = container.querySelector('input[type="file"]');
    expect(picker).toBeTruthy();
    fireEvent.change(picker!, { target: { files: [file] } });
    expect(screen.getByLabelText('research.txt', { exact: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '开始协作' }));
    const handoff = JSON.parse(screen.getByLabelText('协作交接').textContent!);
    expect(new URLSearchParams(handoff.search).get('prompt')).toBe('分析这份资料 & 给出建议');
    expect(handoff.state.sendOnArrival).toBe(true);
    expect(handoff.state.files).toHaveLength(1);
  });
  it('prepares suggestion text without immediately starting work', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '生成一份研究报告' }));
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('生成一份研究报告');
    expect(screen.queryByLabelText('协作交接')).toBeNull();
  });
  it('requires login before submitting and keeps the typed draft', () => {
    mocks.auth.mockReturnValue({ status: 'anonymous', user: null });
    setup();
    fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
      target: { value: '保留这个草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '开始协作' }));
    expect(mocks.login).toHaveBeenCalledWith('manual');
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('保留这个草稿');
    expect(mocks.tasks.mock.calls[0]?.[1]).toMatchObject({ enabled: false });
  });
  it('shows server errors and retries without fabricating tasks', () => {
    const retry = vi.fn();
    mocks.tasks.mockReturnValue({
      ...query(undefined),
      isSuccess: false,
      error: new Error('offline'),
      refetch: retry
    });
    setup();
    const tasks = screen.getByRole('region', { name: '进行中的任务' });
    expect(within(tasks).getByText('暂时无法加载')).toBeTruthy();
    fireEvent.click(within(tasks).getByRole('button', { name: '重新加载' }));
    expect(retry).toHaveBeenCalled();
  });
  it('opens application shortcuts and restores focus on Escape', () => {
    setup();
    const trigger = screen.getByRole('button', { name: '全部应用' });
    fireEvent.click(trigger);
    expect(screen.getByRole('region', { name: '全部应用' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: '全部应用' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
