import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, ComponentsProvider } from '@keeco/components/basic';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UserTaskDefaultsSettingsPage } from './UserTaskDefaultsSettings';
import { AppFrameProvider } from './AppFrame';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';
import { readDocumentOperationMode } from '@keeco/shared/systemAppearance/documentOperationMode';
import {
  defaultUserTaskDefaults,
  readUserTaskDefaults,
  writeUserTaskDefaults
} from '../pages/userTaskDefaults';

const { persist, appearance } = vi.hoisted(() => ({
  persist: vi.fn(),
  appearance: {
    setThemeMode: vi.fn(),
    setThemePackageId: vi.fn(),
    setCustomThemeColor: vi.fn(),
    setFontId: vi.fn(),
    setFontSize: vi.fn()
  }
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'settings-fixture', accountId: 'settings-fixture' },
    logout: vi.fn()
  })
}));
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return { ...actual, useAuthChallenge: () => ({ requestLogin: vi.fn() }) };
});

vi.mock('../../shared/auth/useCurrentUser', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'settings-fixture', accountId: 'settings-fixture' },
    logout: vi.fn()
  })
}));
vi.mock('@keeco/shared/hooks', () => ({
  useUserTaskDefaultsQuery: () => ({ data: undefined }),
  useSelfExecutionModels: () => ({ data: [] }),
  useUpdateUserTaskDefaults: () => ({ mutate: persist })
}));
vi.mock('../sitePreferences', () => ({
  useAppSitePreferences: () => ({
    themeMode: 'light',
    resolvedThemeMode: 'light',
    themePackageId: 'black',
    fontId: 'yahei',
    fontSize: 2,
    ...appearance
  })
}));
beforeEach(() => {
  persist.mockReset();
  Object.values(appearance).forEach((callback) => callback.mockReset());
  writeUserTaskDefaults(defaultUserTaskDefaults);
});
afterEach(() => {
  cleanup();
  localStorage.removeItem('keeco.document-operation-mode.v1:settings-fixture');
  vi.unstubAllGlobals();
  writeUserTaskDefaults(defaultUserTaskDefaults);
});

function renderSettings(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

it('saves document handling for the signed-in user and restores it when settings reopen', async () => {
  const view = () => (
    <MemoryRouter initialEntries={['/settings?section=preferences']}>
      <UserTaskDefaultsSettingsPage />
    </MemoryRouter>
  );
  const first = renderSettings(view());
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '文档操作方式' }));
  fireEvent.click(
    await screen.findByText('仅分析', { selector: '.ant-select-item-option-content' })
  );
  expect(readDocumentOperationMode('settings-fixture')).toBe('analyze');
  first.unmount();
  renderSettings(view());
  expect(screen.getByText('AI 仅分析引用内容，不修改文档。')).toBeTruthy();
});

it('keeps native general preferences separate from model settings', () => {
  vi.stubGlobal('__keecoNativeBridge', { request: vi.fn() });
  renderSettings(
    <MemoryRouter initialEntries={['/settings']}>
      <UserTaskDefaultsSettingsPage />
    </MemoryRouter>
  );
  expect(screen.queryByRole('combobox', { name: '默认模型' })).toBeNull();
  expect(screen.getByRole('combobox', { name: '界面语言' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '语音输入' })).toBeNull();
  expect(screen.queryByRole('region', { name: '性能与存储' })).toBeNull();
  expect(screen.queryByText('正在读取决策设置…')).toBeNull();
  expect(screen.queryByText('决策设置暂不可用')).toBeNull();
});

async function choosePermission(label: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '执行权限' }));
  fireEvent.click(await screen.findByText(label, { selector: '.ant-select-item-option-content' }));
}

it('shows one settings page without category navigation in the unified shell', () => {
  renderSettings(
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
  expect(screen.queryByRole('navigation', { name: '设置分类' })).toBeNull();
  expect(screen.getByRole('combobox', { name: '执行权限' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '语音输入' })).toBeNull();
  expect(screen.getByRole('region', { name: '性能与存储' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '账号与安全' })).toBeNull();
  expect(screen.getAllByRole('region', { name: '关于 KeeCo' }).length).toBeGreaterThan(0);
});

it('requires acknowledgment before saving full access as the default', async () => {
  renderSettings(
    <MemoryRouter initialEntries={['/settings?section=preferences']}>
      <ComponentsProvider theme={{ token: { motion: false } }}>
        <App>
          <UserTaskDefaultsSettingsPage />
        </App>
      </ComponentsProvider>
    </MemoryRouter>
  );
  await choosePermission('完全访问');
  const dialog = await screen.findByRole('dialog', { name: '启用完全访问权限' });
  expect(persist).not.toHaveBeenCalled();
  expect(readUserTaskDefaults().permission).toBe('on_demand');
  expect(
    (within(dialog).getByRole('button', { name: '启用完全访问' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(readUserTaskDefaults().permission).toBe('on_demand');
  await choosePermission('完全访问');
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

it('opens the four general settings destinations instead of mounting editable permission defaults', () => {
  renderSettings(
    <MemoryRouter>
      <UserTaskDefaultsSettingsPage section="general" />
    </MemoryRouter>
  );
  const links = within(screen.getByRole('navigation', { name: '常规设置' })).getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/settings?section=appearance',
    '/settings?section=preferences',
    '/settings?section=voice',
    '/settings?section=performance'
  ]);
  expect(screen.queryByRole('combobox', { name: '执行权限' })).toBeNull();
});

it('shows six appearance choices and restores only display preferences', () => {
  renderSettings(
    <MemoryRouter>
      <UserTaskDefaultsSettingsPage section="appearance" />
    </MemoryRouter>
  );
  expect(screen.getAllByRole('combobox')).toHaveLength(6);
  expect(screen.getByRole('region', { name: '预览' })).toBeTruthy();
  const taskDefaults = readUserTaskDefaults();
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
  expect(appearance.setThemeMode).toHaveBeenCalledWith('system');
  expect(appearance.setFontSize).toHaveBeenCalledWith(2);
  expect(appearance.setThemePackageId).toHaveBeenCalledWith('black');
  expect(readUserTaskDefaults()).toEqual(taskDefaults);
  expect(persist).not.toHaveBeenCalled();
});
