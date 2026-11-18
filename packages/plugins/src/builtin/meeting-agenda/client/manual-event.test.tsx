import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { apiCommand } from '@keeco/shared/api';
import { i18n } from '@keeco/shared/i18n';
import userEvent from '@testing-library/user-event';
import { ManualEventDialog } from './manual-event';
import { PersonalEventDialog } from './personal-event';

vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api')>()),
  apiCommand: vi.fn()
}));
const command = vi.mocked(apiCommand);
let user: ReturnType<typeof userEvent.setup>;
beforeEach(() => {
  user = userEvent.setup();
  command.mockReset();
  command.mockResolvedValue({ event: { id: newEntityId() } });
});

async function enter(name: string, value: string) {
  const input = screen.getByRole('textbox', { name });
  await user.click(input);
  await user.keyboard('{Control>}a{/Control}');
  await user.paste(value);
  await user.tab();
  return input;
}

it('does not create an event with stale dates after invalid input, and accepts a corrected minute value', async () => {
  render(
    <ManualEventDialog
      open
      calendar="隔离日历"
      assertActive={() => {}}
      onClose={() => {}}
      onSaved={() => {}}
    />
  );
  fireEvent.change(screen.getByRole('textbox', { name: '标题' }), {
    target: { value: '隔离验收' }
  });
  await enter('开始时间', '2026-11-17 18:00:27');
  await enter('结束时间', '2026-11-17 18:30:00');
  fireEvent.change(screen.getByRole('textbox', { name: '时区' }), {
    target: { value: 'UTC+08:00' }
  });
  const start = await enter('开始时间', '2026-02-30 18:00');
  await user.click(screen.getByRole('button', { name: '创建日程' }));
  expect(command).not.toHaveBeenCalled();
  expect((start as HTMLInputElement).value).toBe('2026-02-30 18:00');
  await enter('开始时间', '2026-11-17 18:00');
  await user.click(screen.getByRole('button', { name: '创建日程' }));
  await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
  const body = command.mock.calls[0]![1] as { event: { startsAt: string; endsAt: string } };
  expect(new Date(body.event.startsAt).toISOString()).toBe('2026-11-17T10:00:00.000Z');
  expect(new Date(body.event.endsAt).toISOString()).toBe('2026-11-17T10:30:00.000Z');
});

it('blocks an edit with invalid visible time instead of saving the original timestamp', async () => {
  const at = '2026-11-17T10:00:27.000Z';
  render(
    <PersonalEventDialog
      calendar="隔离日历"
      event={{
        id: newEntityId(),
        sourceId: newEntityId(),
        externalId: 'fixture',
        title: '已有日程',
        startsAt: at,
        endsAt: '2026-11-17T10:30:00.000Z',
        timeZone: 'Asia/Shanghai',
        joinUrl: null,
        status: 'scheduled',
        evidence: 'manual',
        observedAt: at,
        revisionAt: at,
        dismissedUntil: null
      }}
      onClose={() => {}}
      onSaved={() => {}}
    />
  );
  await enter('开始时间', 'not a date');
  await user.click(screen.getByRole('button', { name: '保存' }));
  expect(command).not.toHaveBeenCalled();
});

it('saves changed seconds when editing an existing event in the same minute', async () => {
  const at = '2026-11-20T10:00:00.000Z';
  render(
    <PersonalEventDialog
      calendar="隔离日历"
      event={{
        id: newEntityId(),
        sourceId: newEntityId(),
        externalId: 'fixture',
        title: '已有日程',
        startsAt: at,
        endsAt: '2026-11-20T10:30:00.000Z',
        timeZone: 'Asia/Shanghai',
        joinUrl: null,
        status: 'scheduled',
        evidence: 'manual',
        observedAt: at,
        revisionAt: at,
        dismissedUntil: null
      }}
      onClose={() => {}}
      onSaved={() => {}}
    />
  );
  await enter('开始时间', '2026-11-20 18:00:27');
  await enter('结束时间', '2026-11-20 18:30:42');
  await user.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(command).toHaveBeenCalledOnce());
  expect(command.mock.calls[0]![1]).toMatchObject({
    mutation: {
      changes: {
        time: {
          startsAt: '2026-11-20T10:00:27.000Z',
          endsAt: '2026-11-20T10:30:42.000Z'
        }
      }
    }
  });
});

it('switches the open agenda form to English without clearing user input', async () => {
  try {
    render(
      <ManualEventDialog
        open
        calendar="用户日历"
        assertActive={() => {}}
        onClose={() => {}}
        onSaved={() => {}}
      />
    );
    fireEvent.change(screen.getByRole('textbox', { name: '标题' }), {
      target: { value: '保留我的标题' }
    });
    await act(() => i18n.changeLanguage('en-US'));
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe(
      '保留我的标题'
    );
    expect(screen.getByRole('textbox', { name: 'Start time' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create event' })).toBeTruthy();
  } finally {
    await act(() => i18n.changeLanguage('zh-CN'));
  }
});

it('keeps the English form zone unchanged when a start time is entered', async () => {
  try {
    await act(() => i18n.changeLanguage('en-US'));
    render(
      <ManualEventDialog
        open
        calendar="My calendar"
        assertActive={() => {}}
        onClose={() => {}}
        onSaved={() => {}}
      />
    );
    const zone = screen.getByRole('textbox', { name: 'Time zone' }) as HTMLInputElement;
    const initialZone = zone.value;
    await enter('Start time', '2026-11-20 18:00');
    expect(zone.value).toBe(initialZone);
    expect(zone.value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } finally {
    await act(() => i18n.changeLanguage('zh-CN'));
  }
});

it('sends the editable local form details with minute precision and the selected reminder', async () => {
  render(
    <ManualEventDialog
      open
      calendar="隔离日历"
      assertActive={() => {}}
      onClose={() => {}}
      onSaved={() => {}}
    />
  );
  fireEvent.change(screen.getByRole('textbox', { name: '标题' }), {
    target: { value: '完整表单' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '参与人' }), {
    target: { value: 'Alice、李敏，Alice' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '描述' }), {
    target: { value: '保留换行\n第二行' }
  });
  await enter('开始时间', '2026-11-20 18:00');
  await enter('结束时间', '2026-11-20 18:30');
  await user.click(screen.getByRole('button', { name: '创建日程' }));
  await waitFor(() => expect(command).toHaveBeenCalledOnce());
  expect(command.mock.calls[0]![1]).toMatchObject({
    event: { text: '保留换行\n第二行', participants: ['Alice', '李敏'], reminderMinutesBefore: 15 }
  });
});
