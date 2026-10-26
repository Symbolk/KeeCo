import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpenMeetingButton } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/open-meeting';

const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiCommand: command }));
const url = 'https://meeting.tencent.com/s/example';
let popup: {
  closed: boolean;
  opener: unknown;
  close: ReturnType<typeof vi.fn>;
  location: { replace: ReturnType<typeof vi.fn> };
};
beforeEach(() => {
  command.mockReset().mockResolvedValue({ event: { joinUrl: url } });
  popup = { closed: false, opener: {}, close: vi.fn(), location: { replace: vi.fn() } };
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
});
afterEach(() => vi.restoreAllMocks());
it.each(['client', 'web'] as const)(
  'uses the trusted host without opening a browser tab and reports %s acknowledgements',
  async (target) => {
    command.mockResolvedValue({
      event: { joinUrl: url },
      launch: { requested: true, target }
    });
    render(
      <OpenMeetingButton
        eventId="owned-event"
        nativeLaunch
        directJoin={target === 'client'}
        disabled={false}
        assertActive={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
    expect((await screen.findByRole('status')).textContent).toBe(
      target === 'client' ? '已请求打开客户端' : '已打开官方网页'
    );
    expect(window.open).not.toHaveBeenCalled();
    if (target === 'client') {
      expect(screen.getByText('直接入会，音视频及录制按客户端设置')).toBeTruthy();
      expect(screen.getByRole('link', { name: '打开官方网页' }).getAttribute('href')).toBe(url);
    }
  }
);

it('validates the current event before opening its official link without preparing a session or recording', async () => {
  const view = render(
    <OpenMeetingButton eventId="owned-event" disabled={false} assertActive={() => {}} />
  );
  fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
  expect(window.open).toHaveBeenCalledWith('about:blank', '_blank');
  expect(popup.opener).toBeNull();
  expect(popup.location.replace).not.toHaveBeenCalled();
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(url));
  expect(command.mock.calls).toEqual([
    ['/api/v1/meeting-agenda', { action: 'open-meeting', eventId: 'owned-event' }]
  ]);
  view.unmount();
  expect(popup.close).not.toHaveBeenCalled();
});

it('closes the reserved window and keeps a retryable error when a stale or revoked event is rejected', async () => {
  command.mockRejectedValue(new Error('来源已停用'));
  render(<OpenMeetingButton eventId="owned-event" disabled={false} assertActive={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
  expect((await screen.findByRole('alert')).textContent).toBe('来源已停用');
  expect(popup.close).toHaveBeenCalledOnce();
  expect(popup.location.replace).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole('button').className).not.toContain('ant-btn-loading')
  );
  command.mockResolvedValue({ event: { joinUrl: url } });
  fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(url));
});

it('does not launch twice or navigate after the agenda is unmounted', async () => {
  let finish!: (value: unknown) => void;
  command.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const view = render(
    <OpenMeetingButton eventId="owned-event" disabled={false} assertActive={() => {}} />
  );
  const button = screen.getByRole('button', { name: '打开会议' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(command).toHaveBeenCalledOnce();
  view.unmount();
  await act(async () => finish({ event: { joinUrl: url } }));
  expect(popup.close).toHaveBeenCalledOnce();
  expect(popup.location.replace).not.toHaveBeenCalled();
});

it('offers the validated link when popups are blocked, and hides it when the event becomes unavailable', async () => {
  vi.mocked(window.open).mockReturnValue(null);
  const view = render(
    <OpenMeetingButton eventId="owned-event" disabled={false} assertActive={() => {}} />
  );
  fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
  expect((await screen.findByRole('link', { name: '打开官方网页' })).getAttribute('href')).toBe(
    url
  );
  view.rerender(<OpenMeetingButton eventId="owned-event" disabled assertActive={() => {}} />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
});

it('rejects untrusted schemes and rechecks plugin availability after validation', async () => {
  command.mockResolvedValue({ event: { joinUrl: 'file:///tmp/untrusted' } });
  const assertActive = vi.fn();
  render(<OpenMeetingButton eventId="owned-event" disabled={false} assertActive={assertActive} />);
  fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
  await screen.findByRole('alert');
  expect(popup.location.replace).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole('button').className).not.toContain('ant-btn-loading')
  );
  command.mockResolvedValue({ event: { joinUrl: url } });
  assertActive
    .mockImplementationOnce(() => {})
    .mockImplementation(() => {
      throw new Error('插件已停用');
    });
  fireEvent.click(screen.getByRole('button', { name: '打开会议' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('插件已停用'));
  expect(popup.location.replace).not.toHaveBeenCalled();
});
