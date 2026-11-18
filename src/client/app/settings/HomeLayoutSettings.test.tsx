import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { HomeLayoutSettings } from './HomeLayoutSettings';
import { HomeWelcome } from '../desktop/HomeWelcome';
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
function setup() {
  return render(
    <MemoryRouter>
      <HomeLayoutSettings />
      <HomeWelcome />
    </MemoryRouter>
  );
}
async function selectApplication(name: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '首页应用' }));
  fireEvent.click(await screen.findByText(name, { selector: '.ant-select-item-option-content' }));
}
it('saves a shortcut immediately, restores it on reopening, and clears back to welcome only', async () => {
  const view = setup();
  expect(screen.queryByRole('navigation', { name: '首页应用' })).toBeNull();
  await selectApplication('知识库');
  expect(readHomeApplications('owner')).toEqual(['knowledge']);
  expect(
    within(screen.getByRole('navigation', { name: '首页应用' }))
      .getByRole('link', { name: '知识库' })
      .getAttribute('href')
  ).toBe('/knowledge');
  view.unmount();
  setup();
  expect(screen.getByRole('link', { name: '知识库' })).toBeTruthy();
  await selectApplication('知识库');
  expect(readHomeApplications('owner')).toEqual([]);
  expect(screen.queryByRole('navigation', { name: '首页应用' })).toBeNull();
  expect(screen.getByRole('heading', { name: '今天，想做点什么？' })).toBeTruthy();
});
it('reports a failed save and leaves existing shortcuts intact', async () => {
  setHomeApplications(['files'], 'owner');
  setup();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  await selectApplication('知识库');
  expect(screen.getByRole('alert').textContent).toBe('首页布局保存失败，请重试。');
  expect(readHomeApplications('owner')).toEqual(['files']);
  expect(
    within(screen.getByRole('navigation', { name: '首页应用' })).queryByRole('link', {
      name: '知识库'
    })
  ).toBeNull();
});
