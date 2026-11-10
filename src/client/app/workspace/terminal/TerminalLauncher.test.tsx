import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@keeco/components/basic';
import { ApiError } from '../../../shared/api/errors';
const api = vi.hoisted(() => ({ query: vi.fn(), command: vi.fn() }));
vi.mock('../../../shared/api/client', () => ({ apiQuery: api.query, apiCommand: api.command }));
import { TerminalLauncher } from './TerminalLauncher';
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it.each([true, false])(
  'preserves uncertain creation requests and retries confirmed refusal (%s)',
  async (known) => {
    api.query.mockImplementation(async (path: string) =>
      path.endsWith('/environment')
        ? { available: true, directory: '/isolated', shells: [{ path: '/bin/zsh', name: 'zsh' }] }
        : { terminals: [] }
    );
    api.command.mockRejectedValueOnce(
      known
        ? new ApiError(429, 'capacity', { error: { code: 'terminal_limit' } })
        : new ApiError(0, 'network')
    );
    api.command.mockResolvedValueOnce({
      id: '019a1563-a123-7000-8000-000000000001',
      title: '终端'
    });
    const open = vi.fn(() => true);
    render(
      <App>
        <TerminalLauncher target={{}} onOpen={open} />
      </App>
    );
    expect(screen.queryByRole('alert')).toBeNull();
    const button = await screen.findByRole('button', { name: '新建终端' });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(api.command).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    const first = api.command.mock.calls[0]![1].requestKey;
    const second = api.command.mock.calls[1]![1].requestKey;
    expect(first === second).toBe(!known);
  }
);

it.each(['unavailable', 'failed'])(
  'hides the entire launcher when capability is %s',
  async (state) => {
    if (state === 'failed') api.query.mockRejectedValue(new ApiError(503, 'unavailable'));
    else api.query.mockResolvedValue({ available: false, shells: [], reason: 'unavailable' });
    const { container } = render(<TerminalLauncher target={{}} onOpen={() => true} />);
    await waitFor(() => expect(api.query).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');
    expect(screen.queryByText('重新检查')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);
