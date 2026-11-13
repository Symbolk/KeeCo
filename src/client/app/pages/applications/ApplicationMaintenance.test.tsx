import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applicationsApi } from '@keeco/shared/api/applications';
import {
  applicationFixture as fixture,
  applicationInstallationFixture as original,
  applicationFixtureId as id
} from '@keeco/shared/test/application-fixtures';
import { ApplicationMaintenance } from './ApplicationMaintenance';
vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: { versions: vi.fn(), configure: vi.fn(), changeVersion: vi.fn() }
}));
const version = structuredClone(fixture.version);
version.definition.requirements.configurationSchema = {
  type: 'object',
  properties: { collection: { type: 'string', title: '资料集合' } },
  required: ['collection'],
  additionalProperties: false
};
const installation = { ...original, configuration: { collection: 'current' } };
const historical = {
  ...structuredClone(version),
  id: id(30),
  installationConfiguration: { collection: 'previous' }
};
historical.definition.version = '0.9.0';
beforeEach(() => {
  vi.mocked(applicationsApi.versions).mockResolvedValue([version, historical]);
  vi.mocked(applicationsApi.configure).mockResolvedValue(installation);
  vi.mocked(applicationsApi.changeVersion).mockResolvedValue(installation);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount() {
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ApplicationMaintenance
          installation={installation}
          version={version}
          scope={['maintenance-test']}
        />
      </QueryClientProvider>
    </ConfigProvider>
  );
}
it('saves configuration with the current revision only after confirmation', async () => {
  mount();
  const input = await screen.findByLabelText('资料集合');
  await waitFor(() => expect((input as HTMLInputElement).value).toBe('current'));
  fireEvent.change(input, { target: { value: 'updated' } });
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
  expect(applicationsApi.configure).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '确认' }));
  await waitFor(() =>
    expect(applicationsApi.configure).toHaveBeenCalledWith(
      installation.id,
      installation.controlRevision,
      { collection: 'updated' }
    )
  );
  expect((await screen.findByRole('status')).textContent).toContain('配置已保存。');
});
it('restores historical configuration and confirms a version switch separately from authorization', async () => {
  mount();
  await waitFor(() => expect(applicationsApi.versions).toHaveBeenCalled());
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '安装版本' }));
  fireEvent.click(
    await screen.findByText('0.9.0', { selector: '.ant-select-item-option-content' })
  );
  await waitFor(() =>
    expect((screen.getByLabelText('资料集合') as HTMLInputElement).value).toBe('previous')
  );
  fireEvent.click(screen.getByRole('button', { name: '切换版本' }));
  expect(applicationsApi.changeVersion).not.toHaveBeenCalled();
  expect(
    await screen.findByText('新增或变化的功能不会自动获授权。请确认上方的功能与权限声明。')
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await waitFor(() =>
    expect(applicationsApi.changeVersion).toHaveBeenCalledWith(
      installation.id,
      installation.controlRevision,
      historical.id,
      { collection: 'previous' }
    )
  );
  expect(applicationsApi.configure).not.toHaveBeenCalled();
});
it('offers retry when versions cannot be loaded', async () => {
  vi.mocked(applicationsApi.versions).mockRejectedValueOnce(new Error('offline'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  await waitFor(() => expect(applicationsApi.versions).toHaveBeenCalledTimes(2));
});
