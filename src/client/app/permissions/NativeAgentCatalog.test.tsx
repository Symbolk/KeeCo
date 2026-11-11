import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExternalAgentManager } from './ExternalAgentManager';

const { command } = vi.hoisted(() => ({ command: vi.fn() }));
vi.mock('../../shared/api', () => ({ apiCommand: command }));
vi.mock('../../shared/auth', () => ({ useAuth: () => ({ status: 'authenticated' }) }));
vi.mock('@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents', () => ({
  useExternalAgents: () => ({
    data: {
      agents: [
        { provider: 'codex', name: 'Codex', installed: true, aliases: ['codex'] },
        { provider: 'opencode', name: 'OpenCode', installed: false, aliases: ['opencode'] }
      ]
    },
    refresh: vi.fn(),
    loading: false
  })
}));
function Location() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}
afterEach(cleanup);
beforeEach(() => {
  command.mockReset();
});

it('loads native projects into the shared navigation without opening a history dialog', async () => {
  command.mockResolvedValue({
    provider: 'codex',
    projectIds: ['server-issued-project'],
    sessionCount: 3,
    truncated: false
  });
  const changed = vi.fn();
  window.addEventListener('keeco-projects-changed', changed);
  try {
    render(
      <MemoryRouter>
        <ExternalAgentManager />
        <Location />
      </MemoryRouter>
    );
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'OpenCode，未安装' }).hasAttribute('disabled')).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: 'Codex，已安装' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain(
        '/session?project=server-issued-project'
      )
    );
    expect(command).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/external-agents/codex/catalog/sync',
      {}
    );
    expect(changed).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    window.removeEventListener('keeco-projects-changed', changed);
  }
});

it('keeps retry in the list when loading fails and never asks for a model', async () => {
  command.mockRejectedValue(new Error('unavailable'));
  render(
    <MemoryRouter>
      <ExternalAgentManager />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Codex，已安装' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(/默认模型|登录/)).toBeNull();
});
