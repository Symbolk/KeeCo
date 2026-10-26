import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Page from '../../../../packages/plugins/src/builtin/meeting-agenda/client/page';
const get = vi.hoisted(() =>
  vi.fn(async (path: string) =>
    path.endsWith('/capability') ? { available: true } : { sources: [], events: [] }
  )
);
vi.mock('@keeco/shared/api/client', () => ({ apiGet: get, apiCommand: vi.fn() }));
it('offers only the two supported meeting sources and no native discovery or manual-source detour', async () => {
  render(<Page embedded assertActive={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: '日程来源' }));
  expect(screen.getByRole('button', { name: '连接飞书会议' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '连接腾讯会议' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '连接日历' })).toBeNull();
  expect(screen.queryByRole('button', { name: '自动发现日历' })).toBeNull();
  expect(screen.queryByRole('button', { name: '手动添加' })).toBeNull();
  expect(get.mock.calls.some(([path]) => path.includes('system-calendars'))).toBe(false);
});
