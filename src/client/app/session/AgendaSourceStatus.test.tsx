import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { AgendaSource } from '@keeco/contracts';
import { AgendaSourceStatus } from '../../../../packages/plugins/src/modules/meeting-agenda/client/source-status';

afterEach(cleanup);
const source: AgendaSource = {
  id: 'view-only',
  provider: 'feishu',
  label: '日历',
  enabled: true,
  connection: 'connected',
  createdAt: '2026-10-29T00:00:00Z'
};

it('does not confuse connection with a completed sync and retains the last successful time on failure', () => {
  const view = render(<AgendaSourceStatus source={source} />);
  expect(screen.getByText('未同步')).toBeTruthy();
  expect(screen.queryByText('已同步')).toBeNull();
  view.rerender(<AgendaSourceStatus source={{ ...source, lastSyncedAt: source.createdAt }} />);
  expect(screen.getByText('已同步')).toBeTruthy();
  view.rerender(
    <AgendaSourceStatus
      source={{
        ...source,
        lastSyncedAt: source.createdAt,
        connection: 'error',
        syncError: '日历授权已过期'
      }}
    />
  );
  expect(screen.getByText('未同步')).toBeTruthy();
  expect(screen.getByText('日历授权已过期')).toBeTruthy();
  expect(view.container.querySelector('time')?.dateTime).toBe(source.createdAt);
  view.rerender(
    <AgendaSourceStatus
      source={{ ...source, connection: 'error', syncError: '日历授权已过期' }}
      syncing
    />
  );
  expect(screen.getByText('同步中')).toBeTruthy();
  expect(screen.queryByText('已同步')).toBeNull();
});

it('does not imply that manually entered or disabled sources were synchronized', () => {
  const view = render(<AgendaSourceStatus source={{ ...source, connection: 'manual' }} />);
  expect(screen.getByText('手动整理')).toBeTruthy();
  view.rerender(
    <AgendaSourceStatus source={{ ...source, enabled: false, lastSyncedAt: source.createdAt }} />
  );
  expect(screen.getByText('已停用')).toBeTruthy();
  expect(screen.queryByText('已同步')).toBeNull();
});
