import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CompanionWindowSettings } from './CompanionWindowSettings';
const bridge = vi.hoisted(() => ({
  getCompanion: vi.fn(),
  controlCompanion: vi.fn(),
  onCompanion: vi.fn(() => () => {})
}));
vi.mock('../../shared/host/hostBridge', () => ({ readHostBridge: () => bridge }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('loads saved preferences, waits for host persistence, and preserves state on failure', async () => {
  bridge.getCompanion.mockResolvedValue({ enabled: false, quiet: true, expanded: false });
  bridge.controlCompanion.mockRejectedValueOnce(new Error('disk_full'));
  render(<CompanionWindowSettings />);
  await waitFor(() =>
    expect(
      screen.getByRole('switch', { name: '本机扣嗒免打扰' }).getAttribute('aria-checked')
    ).toBe('true')
  );
  fireEvent.click(screen.getByRole('switch', { name: '桌面浮窗' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('switch', { name: '桌面浮窗' }).getAttribute('aria-checked')).toBe(
    'false'
  );
  bridge.controlCompanion.mockResolvedValue({ enabled: true, quiet: true, expanded: false });
  fireEvent.click(screen.getByRole('switch', { name: '桌面浮窗' }));
  await waitFor(() =>
    expect(screen.getByRole('switch', { name: '桌面浮窗' }).getAttribute('aria-checked')).toBe(
      'true'
    )
  );
  expect(bridge.controlCompanion).toHaveBeenLastCalledWith({ action: 'show' });
});
