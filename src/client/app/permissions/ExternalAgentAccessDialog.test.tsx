import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExternalAgentAvailability } from '@keeco/contracts';
import { ExternalAgentAccessDialog } from './ExternalAgentAccessDialog';
const { get, command } = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('../../shared/api/client', () => ({ apiGet: get, apiCommand: command }));
const agent: ExternalAgentAvailability = {
  provider: 'codex',
  name: 'Codex',
  aliases: ['codex'],
  installed: true,
  available: false,
  state: 'authorization-required',
  authentication: 'signed-in',
  message: '请允许委托执行任务',
  installationUrl: ''
};
const permission = {
  id: 'external.codex.run',
  description: '委托 Codex 执行任务',
  registered: true,
  canAuthorize: true,
  settingsRevision: 3,
  definitionDigest: 'a'.repeat(64)
};
beforeEach(() => {
  get.mockResolvedValue({ capabilities: [permission] });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('opens without granting and authorizes only the reviewed capability revision on explicit consent', async () => {
  const close = vi.fn(),
    refresh = vi.fn().mockResolvedValue(undefined);
  command.mockResolvedValue({
    changes: [{ capability: permission.id, enabled: true, revision: 4 }]
  });
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      onRefresh={refresh}
      onClose={close}
    />
  );
  const allow = await screen.findByRole('button', { name: '授权并继续' });
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(allow);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(command).toHaveBeenCalledExactlyOnceWith('/api/v1/account/capability-settings/batch', {
    executorKey: 'external:codex',
    enabled: true,
    items: [{ capability: 'external.codex.run', revision: 3, definitionDigest: 'a'.repeat(64) }]
  });
  expect(refresh).toHaveBeenCalledOnce();
});

it('keeps a rejected authorization open and requires a fresh review before retry', async () => {
  const close = vi.fn(),
    refresh = vi.fn().mockResolvedValue(undefined);
  command.mockRejectedValue(new Error('conflict'));
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      onRefresh={refresh}
      onClose={close}
    />
  );
  const allow = await screen.findByRole('button', { name: '授权并继续' });
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(allow);
  await screen.findByText('未能确认授权结果，请重新检查后再试。');
  expect(close).not.toHaveBeenCalled();
  expect((allow as HTMLButtonElement).disabled).toBe(true);
  expect(refresh).toHaveBeenCalledOnce();
  get.mockResolvedValue({ capabilities: [{ ...permission, settingsRevision: 4 }] });
  command.mockResolvedValue({ changes: [] });
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(allow);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(command.mock.calls[1]?.[1].items[0].revision).toBe(4);
});

it('does not offer approval for denied capabilities or turn connection failures into authorization', async () => {
  get.mockResolvedValue({ capabilities: [{ ...permission, canAuthorize: false }] });
  const props = {
    provider: 'codex' as const,
    loading: false,
    onRefresh: vi.fn(),
    onClose: vi.fn()
  };
  const view = render(<ExternalAgentAccessDialog {...props} agent={agent} />);
  await screen.findByText('当前无法授权这项能力，请检查能力与授权设置。');
  expect((screen.getByRole('button', { name: '授权并继续' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  view.rerender(
    <ExternalAgentAccessDialog
      {...props}
      agent={{ ...agent, state: 'connection-required', message: '连接检查失败' }}
    />
  );
  expect(screen.queryByRole('button', { name: '授权并继续' })).toBeNull();
  expect(screen.getByText('连接检查失败')).toBeTruthy();
  expect(command).not.toHaveBeenCalled();
});

it('reviews the original folder and both scopes in one dialog, granting only after one confirmation', async () => {
  const pending = { id: 'grant', path: '/test/work', state: 'pending' };
  const changed = vi.fn(),
    close = vi.fn();
  command.mockImplementation(async (path: string) =>
    path.endsWith('/choose')
      ? { grant: pending }
      : path.endsWith('/approve')
        ? { grant: { ...pending, state: 'active' } }
        : { changes: [] }
  );
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      project={{
        projectId: 'project',
        sessionId: 'session',
        originalPath: pending.path,
        onChange: changed
      }}
      onClose={close}
      onRefresh={vi.fn()}
    />
  );
  await screen.findByText('/test/work');
  const allow = screen.getByRole('button', { name: '授权并继续' });
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  expect(command).toHaveBeenCalledExactlyOnceWith('/api/v1/external-agents/codex/projects/choose', {
    sessionId: 'session'
  });
  expect(changed.mock.calls.every(([grant]) => grant === undefined)).toBe(true);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.queryByText('使用原项目目录')).toBeNull();
  fireEvent.click(allow);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(command).toHaveBeenNthCalledWith(
    2,
    '/api/v1/external-agents/codex/projects/grant/approve',
    {}
  );
  expect(command).toHaveBeenNthCalledWith(3, '/api/v1/account/capability-settings/batch', {
    executorKey: 'external:codex',
    enabled: true,
    items: [
      { capability: permission.id, revision: 3, definitionDigest: permission.definitionDigest }
    ]
  });
  expect(changed).toHaveBeenLastCalledWith({ ...pending, state: 'active' });
});

it('does not grant either scope when cancelled and does not require a folder merely to use an agent', async () => {
  const close = vi.fn();
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      onClose={close}
      onRefresh={vi.fn()}
    />
  );
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(false)
  );
  expect(screen.queryByRole('region', { name: '本地文件夹授权范围' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(command).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it('keeps a missing folder actionable and blocks authorization instead of suggesting a host update', async () => {
  const { ApiError } = await import('../../shared/api/errors');
  command.mockRejectedValue(new ApiError(409, '这个目录已移动或删除。请恢复到原路径后重新检查。'));
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      project={{
        projectId: 'project',
        sessionId: 'session',
        originalPath: '/missing/work',
        onChange: vi.fn()
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
    />
  );
  await screen.findByText('这个目录已移动或删除。请恢复到原路径后重新检查。');
  expect(screen.getByText('/missing/work')).toBeTruthy();
  expect((screen.getByRole('button', { name: '授权并继续' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(command).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/宿主已更新/)).toBeNull();
  command.mockResolvedValue({ grant: { id: 'grant', path: '/missing/work', state: 'pending' } });
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '授权并继续' }) as HTMLButtonElement).disabled).toBe(
      false
    )
  );
  expect(command).toHaveBeenLastCalledWith('/api/v1/external-agents/codex/projects/choose', {
    sessionId: 'session'
  });
  expect(command).toHaveBeenCalledTimes(2);
});

it('skips an existing agent grant and keeps folder revocation in the same dialog', async () => {
  const active = { id: 'grant', path: '/test/work', state: 'active' };
  get.mockResolvedValue({ grant: active });
  command.mockResolvedValue({ grant: { ...active, state: 'revoked' } });
  const changed = vi.fn();
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={{ ...agent, available: true, state: 'available' }}
      loading={false}
      project={{
        sessionId: 'session',
        grant: active as import('./ExternalProjectAccess').ExternalProjectGrant,
        onChange: changed
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
    />
  );
  const revoke = screen.getByRole('button', { name: '撤销目录授权' });
  await waitFor(() => expect((revoke as HTMLButtonElement).disabled).toBe(false));
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(revoke);
  await screen.findByText('目录授权已撤销。');
  expect(changed).toHaveBeenCalledWith(undefined);
  expect(command).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/external-agents/codex/projects/grant/revoke',
    {}
  );
});

it('reports partial success, preserves the active folder and does not approve it again on retry', async () => {
  const pending = { id: 'grant', path: '/test/work', state: 'pending' };
  const close = vi.fn(),
    changed = vi.fn();
  command.mockImplementation(async (path: string) => {
    if (path.endsWith('/choose')) return { grant: pending };
    if (path.endsWith('/approve')) return { grant: { ...pending, state: 'active' } };
    throw new Error('conflict');
  });
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      project={{ sessionId: 'session', onChange: changed }}
      onClose={close}
      onRefresh={vi.fn()}
    />
  );
  const allow = screen.getByRole('button', { name: '授权并继续' });
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(allow);
  await screen.findByText(
    '目录已授权，但智能体授权未能确认。请重新检查后重试；也可以撤销目录授权。'
  );
  expect(close).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledWith({ ...pending, state: 'active' });
  command.mockResolvedValue({ changes: [] });
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(allow);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(command.mock.calls.filter(([path]) => path.endsWith('/approve'))).toHaveLength(1);
});

it('reviews the saved project folder without opening another folder picker or granting automatically', async () => {
  command.mockResolvedValue({ grant: { id: 'grant', path: '/current/folder', state: 'pending' } });
  render(
    <ExternalAgentAccessDialog
      provider="codex"
      agent={agent}
      loading={false}
      project={{ projectId: 'project', onChange: vi.fn() }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
    />
  );
  await screen.findByText('/current/folder');
  expect(command).toHaveBeenCalledExactlyOnceWith('/api/v1/external-agents/codex/projects/choose', {
    projectId: 'project'
  });
  expect(screen.queryByRole('button', { name: '选择文件夹' })).toBeNull();
});
