import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api';
import { InvitationDialog } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/invitation';

const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiCommand: command }));

// HTTP result fixtures exercise form state and request correlation only.
// They do not call, debug or validate a model or invitation extraction.
const draft = {
  provider: 'feishu',
  title: '原日程',
  startsAt: null,
  endsAt: null,
  joinUrl: null
};
async function reviewedDraft() {
  const saved = vi.fn();
  render(<InvitationDialog open onClose={() => {}} onSaved={saved} assertActive={() => {}} />);
  fireEvent.change(screen.getByLabelText('会议邀请'), { target: { value: '日程邀请原文' } });
  fireEvent.click(screen.getByRole('button', { name: '解析日程' }));
  await screen.findByLabelText('会议主题');
  return saved;
}

it('keeps an edited invitation after a committed-request conflict and changes its key only for explicit new creation', async () => {
  command
    .mockReset()
    .mockResolvedValueOnce({ draft })
    .mockRejectedValueOnce(new ApiError(0, '响应丢失'))
    .mockRejectedValueOnce(
      new ApiError(409, '原请求已创建日程，当前修改尚未保存。', {
        error: { code: 'agenda_command_conflict' }
      })
    )
    .mockResolvedValueOnce({ event: { id: 'server-event' } });
  const saved = await reviewedDraft();
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await screen.findByRole('alert');
  fireEvent.change(screen.getByLabelText('会议主题'), { target: { value: '修改后的日程' } });
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await screen.findByText('原请求已创建日程，当前修改尚未保存。');
  expect((screen.getByLabelText('会议主题') as HTMLInputElement).value).toBe('修改后的日程');
  expect((screen.getByRole('button', { name: '保存日程' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  fireEvent.submit(screen.getByLabelText('会议主题').closest('form')!);
  expect(command).toHaveBeenCalledTimes(3);
  expect(saved).not.toHaveBeenCalled();
  expect(command.mock.calls[1]![1].commandKey).toBe(command.mock.calls[2]![1].commandKey);

  fireEvent.click(screen.getByRole('button', { name: '保留当前内容，另建日程' }));
  expect(command).toHaveBeenCalledTimes(3);
  expect((screen.getByLabelText('会议主题') as HTMLInputElement).value).toBe('修改后的日程');
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(command.mock.calls[3]![1]).toMatchObject({
    action: 'save-invitation',
    draft: { ...draft, title: '修改后的日程' }
  });
  expect(command.mock.calls[3]![1].commandKey).not.toBe(command.mock.calls[2]![1].commandKey);
});

it('retries an unchanged failed invitation with the exact original payload and request key', async () => {
  command
    .mockReset()
    .mockResolvedValueOnce({ draft })
    .mockRejectedValueOnce(new ApiError(503, '暂不可用'))
    .mockResolvedValueOnce({ event: { id: 'server-event' } });
  const saved = await reviewedDraft();
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await screen.findByRole('alert');
  expect((screen.getByLabelText('会议主题') as HTMLInputElement).value).toBe(draft.title);
  fireEvent.click(screen.getByRole('button', { name: '保存日程' }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(command.mock.calls[1]).toEqual(command.mock.calls[2]);
});
