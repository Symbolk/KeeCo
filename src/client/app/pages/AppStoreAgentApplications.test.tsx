import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ExternalAgentAvailability } from '@keeco/contracts';
import { AppStoreAgentApplications } from './AppStoreAgentApplications';

const source = vi.hoisted(() => ({
  data: undefined as { agents: ExternalAgentAvailability[] } | undefined,
  loading: false,
  settled: true,
  error: undefined as string | undefined,
  refresh: vi.fn()
}));
vi.mock('@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents', () => ({
  useExternalAgents: () => source
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { kind: 'local-owner', ownerId: '019f0000-0000-7000-8000-000000000002' }
  })
}));
vi.mock('@keeco/shared/hooks', () => ({ useSelfModels: () => ({ data: [] }) }));
vi.mock('../permissions/ExternalAgentAccessDialog', () => ({
  ExternalAgentAccessDialog: () => <div role="dialog">原有授权流程</div>
}));
vi.mock('@keeco/components/advanced/ProPageContainer', () => ({
  ProPageContainer: ({ children }: { children: React.ReactNode }) => <main>{children}</main>
}));
const codex: ExternalAgentAvailability = {
  provider: 'codex',
  name: 'Codex',
  aliases: ['代码助手'],
  installed: true,
  available: true,
  state: 'available',
  message: '已连接',
  installationUrl: 'https://example.test/codex',
  authentication: 'signed-in'
};
function Location() {
  const l = useLocation();
  return (
    <output aria-label="导航状态">
      {JSON.stringify({ pathname: l.pathname, state: l.state })}
    </output>
  );
}
function mount(query = 'section=agent-apps') {
  return render(
    <MemoryRouter initialEntries={['/market?' + query]}>
      <Location />
      <AppStoreAgentApplications />
    </MemoryRouter>
  );
}
beforeEach(() => {
  source.data = { agents: [{ ...codex }] };
  source.loading = false;
  source.error = undefined;
  source.refresh.mockClear();
});
afterEach(cleanup);
it('separates program detection from execution permission', () => {
  source.data = { agents: [{ ...codex, available: false, state: 'authorization-required' }] };
  mount();
  expect(screen.getByRole('link', { name: /Codex/ }).textContent).toContain('已检测到程序');
  expect(screen.getByRole('link', { name: /Codex/ }).textContent).toContain('待授权');
  expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
});
it.each([
  { installed: false, available: true, state: 'available' as const },
  { installed: true, available: false, state: 'available' as const },
  { installed: true, available: true, state: 'unsupported' as const }
])('does not launch an inconsistent or unsupported runtime: %j', (state) => {
  source.data = { agents: [{ ...codex, ...state }] };
  mount('section=agent-apps&agentProvider=codex');
  expect((screen.getByRole('button', { name: '在会话中使用' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});
it('creates only an editable shared-session selection without fabricated installation IDs', () => {
  mount('section=agent-apps&agentProvider=codex');
  fireEvent.click(screen.getByRole('button', { name: '在会话中使用' }));
  const nav = JSON.parse(screen.getByLabelText('导航状态').textContent!);
  expect(nav.pathname).toBe('/session');
  expect(nav.state.mentionAgent.id).toBe('external:codex');
  expect(nav.state.mentionAgent.installationId).toBeUndefined();
  expect(nav.state.launchPrompt).toBeUndefined();
});
it('blocks handoff during revalidation even when previous availability was ready', () => {
  source.loading = true;
  mount('section=agent-apps&agentProvider=codex');
  expect((screen.getByRole('button', { name: '在会话中使用' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});
it('uses the existing consent dialog only after an explicit action', () => {
  mount('section=agent-apps&agentProvider=codex');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '连接与授权' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
});
it('does not infer a provider from an unknown deep link', () => {
  mount('section=agent-apps&agentProvider=unknown');
  expect(screen.getByText('当前宿主未提供此应用')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
});
it('clears the provider when returning to application discovery', () => {
  mount('section=agent-apps&agentProvider=codex&search=代码助手');
  const href = screen.getByRole('link', { name: '发现应用' }).getAttribute('href')!;
  const query = new URL(href, 'https://example.test').searchParams;
  expect(query.get('section')).toBeNull();
  expect(query.get('agentProvider')).toBeNull();
  expect(query.get('search')).toBe('代码助手');
});
it('offers retry without using stale catalog facts after a failure', () => {
  source.data = undefined;
  source.error = '扫描失败';
  mount();
  expect(screen.getByText('应用读取失败')).toBeTruthy();
  expect(screen.queryByText('Codex')).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: '重新检查' })[0]!);
  expect(source.refresh).toHaveBeenCalledTimes(1);
});
