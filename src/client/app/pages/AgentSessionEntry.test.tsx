import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AgentSessionEntry } from './AgentSessionEntry';

const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', () => ({ apiCommand: command }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function Destination() {
  const location = useLocation();
  return (
    <div>
      {location.pathname} {location.state?.mentionAgent?.id} {location.state?.mentionAgent?.name}
    </div>
  );
}
function renderEntry() {
  render(
    <MemoryRouter initialEntries={['/application']}>
      <Routes>
        <Route
          path="/application"
          element={<AgentSessionEntry runtimeSessionId="runtime" title="销售分析" />}
        />
        <Route path="/session/:sessionId" element={<Destination />} />
      </Routes>
    </MemoryRouter>
  );
}
it('opens the server-owned Session with the installed agent selected', async () => {
  command.mockResolvedValue({ sessionId: 'saved-session', agentId: 'installed-agent' });
  renderEntry();
  expect(await screen.findByText('/session/saved-session installed-agent 销售分析')).toBeTruthy();
  expect(command).toHaveBeenCalledWith('/api/v1/agent-executions/conversation', {
    runtimeSessionId: 'runtime'
  });
});
it('shows a refusal without starting a separate execution', async () => {
  command.mockRejectedValue(new Error('revoked'));
  renderEntry();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(command).toHaveBeenCalledTimes(1);
});
