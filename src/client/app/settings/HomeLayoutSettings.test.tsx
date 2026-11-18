import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HomeLayoutSettings } from './HomeLayoutSettings';
import { readHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import {
  readHomeApplications,
  setHomeApplications
} from '../../shared/systemAppearance/homeApplications';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { kind: 'local-owner', ownerId: 'owner', id: 'local-user' } })
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});
async function selectMode(name: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '首页布局' }));
  fireEvent.click(await screen.findByText(name, { selector: '.ant-select-item-option-content' }));
}
it('defaults to the design list, saves cards, and restores the choice without changing saved shortcuts', async () => {
  setHomeApplications(['files'], 'owner');
  const view = render(<HomeLayoutSettings />);
  expect(readHomeDisplayMode('owner')).toBe('list');
  await selectMode('卡片');
  expect(readHomeDisplayMode('owner')).toBe('cards');
  view.unmount();
  render(<HomeLayoutSettings />);
  expect(screen.getByText('卡片')).toBeTruthy();
  expect(readHomeApplications('owner')).toEqual(['files']);
  await selectMode('列表');
  expect(readHomeDisplayMode('owner')).toBe('list');
});
it('reports a failed save and retains the last persisted display choice', async () => {
  render(<HomeLayoutSettings />);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  await selectMode('卡片');
  expect(screen.getByRole('alert').textContent).toBe('首页布局保存失败，请重试。');
  expect(readHomeDisplayMode('owner')).toBe('list');
});
