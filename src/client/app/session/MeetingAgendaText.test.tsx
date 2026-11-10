import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { InvitationDialog } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/invitation';
const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({
  apiCommand: (...args: unknown[]) => command(...args)
}));
beforeEach(() => command.mockReset());
it('preserves invitation and reviewed fields on failure, retries with the same command key, and resets after save', async () => {
  const saved = vi.fn();
  const view = render(
    <InvitationDialog open onClose={() => {}} onSaved={saved} assertActive={() => {}} />
  );
  fireEvent.change(screen.getByLabelText('会议邀请'), { target: { value: '产品评审邀请' } });
  command.mockRejectedValueOnce(new Error('模型暂不可用'));
  fireEvent.click(screen.getByRole('button', { name: '解析日程' }));
  expect((await screen.findByRole('alert')).textContent).toContain('模型暂不可用');
  expect((screen.getByLabelText('会议邀请') as HTMLInputElement).value).toBe('产品评审邀请');
  command.mockResolvedValueOnce({
    draft: { provider: 'feishu', title: '产品评审', startsAt: null, endsAt: null, joinUrl: null }
  });
  fireEvent.click(screen.getByRole('button', { name: '解析日程' }));
  await screen.findByLabelText('会议主题');
  fireEvent.change(screen.getByLabelText('会议主题'), { target: { value: '已核对主题' } });
  command.mockRejectedValueOnce(new Error('保存失败'));
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('保存失败'));
  const first = command.mock.calls.at(-1)![1];
  expect((screen.getByLabelText('会议主题') as HTMLInputElement).value).toBe('已核对主题');
  command.mockResolvedValueOnce({ event: { id: 'server-event' } });
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(command.mock.calls.at(-1)![1]).toEqual(first);
  view.rerender(
    <InvitationDialog open onClose={() => {}} onSaved={saved} assertActive={() => {}} />
  );
  expect((screen.getByLabelText('会议邀请') as HTMLInputElement).value).toBe('');
});
it('invalidates a parsed draft when the original invitation changes', async () => {
  render(<InvitationDialog open onClose={() => {}} onSaved={() => {}} assertActive={() => {}} />);
  fireEvent.change(screen.getByLabelText('会议邀请'), { target: { value: '第一场会议' } });
  command.mockResolvedValueOnce({
    draft: { provider: null, title: '', startsAt: null, endsAt: null, joinUrl: null }
  });
  fireEvent.click(screen.getByRole('button', { name: '解析日程' }));
  await screen.findByLabelText('会议主题');
  fireEvent.change(screen.getByLabelText('会议邀请'), { target: { value: '另一场会议' } });
  expect(screen.queryByRole('button', { name: '保存日程' })).toBeNull();
  expect(screen.getByRole('button', { name: '解析日程' })).toBeTruthy();
});
