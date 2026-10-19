import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, ComponentsProvider } from '@keeco/components/basic';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UserTaskDefaultsSettingsPage } from './UserTaskDefaultsSettings';
import { AppFrameProvider } from './AppFrame';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';
import {
  defaultUserTaskDefaults,
  readUserTaskDefaults,
  writeUserTaskDefaults
} from '../pages/userTaskDefaults';

const { persist } = vi.hoisted(() => ({ persist: vi.fn() }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'settings-fixture' }, logout: vi.fn() }),
  useAuthChallenge: () => ({ requestLogin: vi.fn() })
}));
vi.mock('@keeco/shared/hooks', () => ({
  useUserTaskDefaultsQuery: () => ({ data: undefined }),
  useSelfExecutionModels: () => ({ data: [] }),
  useUpdateUserTaskDefaults: () => ({ mutate: persist })
}));
vi.mock('../sitePreferences', () => ({
  useAppSitePreferences: () => ({ themeMode: 'light', resolvedThemeMode: 'light' })
}));
beforeEach(() => {
  persist.mockReset();
  writeUserTaskDefaults(defaultUserTaskDefaults);
});
afterEach(() => {
  cleanup();
  writeUserTaskDefaults(defaultUserTaskDefaults);
});

it('keeps settings categories available inside the unified navigation shell', () => {
  render(
    <MemoryRouter initialEntries={['/settings?section=preferences']}>
      <ComponentsProvider>
        <App>
          <DesktopWindowProvider
            value={{
              embedded: true,
              navigationProvided: true,
              setCloseWarning: () => {},
              preservesDestination: () => true
            }}
          >
            <AppFrameProvider>
              <UserTaskDefaultsSettingsPage />
            </AppFrameProvider>
          </DesktopWindowProvider>
        </App>
      </ComponentsProvider>
    </MemoryRouter>
  );
  const categories = screen.getByRole('navigation', { name: '设置分类' });
  expect(within(categories).getByRole('button', { name: '任务偏好' })).toBeTruthy();
  expect(within(categories).getByRole('button', { name: '语音输入' })).toBeTruthy();
});

it('requires acknowledgment before saving full access as the default', async () => {
  render(
    <MemoryRouter initialEntries={['/settings?section=preferences']}>
      <ComponentsProvider theme={{ token: { motion: false } }}>
        <App>
          <UserTaskDefaultsSettingsPage />
        </App>
      </ComponentsProvider>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('radio', { name: '完全访问' }));
  const dialog = await screen.findByRole('dialog', { name: '启用完全访问权限' });
  expect(persist).not.toHaveBeenCalled();
  expect(readUserTaskDefaults().permission).toBe('on_demand');
  expect(
    (within(dialog).getByRole('button', { name: '启用完全访问' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(readUserTaskDefaults().permission).toBe('on_demand');
  fireEvent.click(screen.getByRole('radio', { name: '完全访问' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: /我了解此设置/ }));
  fireEvent.click(screen.getByRole('button', { name: '启用完全访问' }));
  await waitFor(() => expect(readUserTaskDefaults().permission).toBe('full_access'));
  expect(persist).not.toHaveBeenCalled();
});

vi.mock('../../shared/hooks/useUserDefaultModel', () => ({
  useUserDefaultModel: () => ({
    data: {
      defaultModelId: 'auto',
      effectiveModelId: 'default-model',
      displayName: 'Default',
      available: true
    },
    label: 'Default · 默认',
    save: { mutate: vi.fn() }
  })
}));
