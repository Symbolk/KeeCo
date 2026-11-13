import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionSelection } from '@keeco/contracts';
import { applicationsApi } from '@keeco/shared/api/applications';
import SessionComposerInput from '../SessionComposerInput';
import {
  applicationInstallationFixture as installation,
  applicationInstallationDetailFixture as detail,
  applicationCapabilityFixture as capability,
  applicationSessionSelectionFixture as pin,
  applicationFixtureId as id
} from '@keeco/shared/test/application-fixtures';
import {
  useSessionApplications,
  selectableApplicationCapabilities
} from './useSessionApplications';
const identity = vi.hoisted(() => ({ ownerId: 'owner', status: 'authenticated' }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    user: { kind: 'local-owner', ownerId: identity.ownerId },
    status: identity.status
  })
}));
vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: {
    installations: vi.fn(),
    installationDetail: vi.fn(),
    capabilities: vi.fn(),
    refreshSessionSelection: vi.fn()
  }
}));
const accepted = vi.fn();
function Harness({
  initial = [],
  shortcuts = false
}: {
  initial?: AppSessionSelection[];
  shortcuts?: boolean;
}) {
  const [selected, setSelected] = useState(initial);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const apps = useSessionApplications(selected, setSelected);
  return (
    <>
      {shortcuts && (
        <SessionComposerInput
          value={text}
          onValueChange={setText}
          onSubmit={accepted}
          applicationControl={apps.control}
        />
      )}
      <button onClick={apps.control.onOpen}>选择应用</button>
      <button onClick={() => apps.openFor(installation.id)}>从商店打开</button>
      <button
        onClick={async () => {
          try {
            const current = await apps.validate();
            accepted(current);
          } catch (cause) {
            setError((cause as Error).message);
          }
        }}
      >
        发送
      </button>
      <output data-testid="selection">{JSON.stringify(selected)}</output>
      {error && <p>{error}</p>}
      {!shortcuts && apps.control.summary}
      {!shortcuts && apps.control.panel}
    </>
  );
}
function mount(initial: AppSessionSelection[] = [], shortcuts = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <QueryClientProvider client={client}>
          <Harness initial={initial} shortcuts={shortcuts} />
        </QueryClientProvider>
      </ConfigProvider>
    )
  };
}
beforeEach(() => {
  identity.ownerId = 'owner';
  identity.status = 'authenticated';
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue(detail);
  vi.mocked(applicationsApi.capabilities).mockResolvedValue([capability]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('selects an installed application from @ without submitting or replacing the surrounding draft', async () => {
  mount([], true);
  const input = screen.getByRole('textbox', { name: '消息输入' });
  fireEvent.change(input, { target: { value: '请帮我 @知识' } });
  fireEvent.click(await screen.findByRole('option', { name: /^知识库/ }));
  expect((input as HTMLTextAreaElement).value).toBe('请帮我 @知识库 ');
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([pin]);
  expect(document.querySelector('.agent-composer__tag-mirror')?.textContent).toContain('@知识库');
  expect(document.querySelector('.session-applications-selected')).toBeNull();
  expect(accepted).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Backspace', target: { selectionStart: 8, selectionEnd: 8 } });
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([]);
  expect((input as HTMLTextAreaElement).value).toBe('请帮我  ');
});
it('selects only the requested operation from / using the shared exact application pins', async () => {
  vi.mocked(applicationsApi.capabilities).mockResolvedValue([
    capability,
    { ...capability, id: id(8), key: 'list', title: '列出资料' }
  ]);
  mount([], true);
  const input = screen.getByRole('textbox', { name: '消息输入' });
  fireEvent.change(input, { target: { value: '/搜索资料' } });
  await screen.findByRole('option', { name: /知识库 · 搜索资料/ });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([pin]);
  expect(accepted).not.toHaveBeenCalled();
  expect((input as HTMLTextAreaElement).value).toBe('@知识库 ');
});
it('does not turn a typed application name into a grant and disables disconnected suggestions', async () => {
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...detail,
    installation: {
      ...installation,
      observedState: 'failed',
      effective: null,
      failure: { code: 'connection-required', message: '请连接知识库' }
    }
  });
  mount([], true);
  const input = screen.getByRole('textbox', { name: '消息输入' });
  fireEvent.change(input, { target: { value: '@知识库' } });
  const option = await screen.findByRole('option', { name: /知识库/ });
  expect((option as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(option);
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([]);
  expect(applicationsApi.capabilities).not.toHaveBeenCalled();
  expect(accepted).not.toHaveBeenCalled();
});
it('keeps the input and selections intact when shortcut discovery fails, then retries', async () => {
  vi.mocked(applicationsApi.installations).mockRejectedValueOnce(new Error('offline'));
  mount([], true);
  const input = screen.getByRole('textbox', { name: '消息输入' });
  fireEvent.change(input, { target: { value: '@知识库' } });
  fireEvent.click(await screen.findByRole('option', { name: '重试读取应用' }));
  await screen.findByRole('option', { name: /^知识库/ });
  expect((input as HTMLTextAreaElement).value).toBe('@知识库');
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([]);
});
it('loads only on demand and selects an exact installation, preparation revision and capability', async () => {
  mount();
  expect(applicationsApi.installations).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '选择应用' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: '搜索资料' }));
  expect(applicationsApi.capabilities).toHaveBeenCalledWith(
    installation.id,
    expect.any(AbortSignal),
    'session'
  );
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([pin]);
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(accepted).toHaveBeenCalledWith([pin]));
  expect(vi.mocked(applicationsApi.capabilities).mock.calls.length).toBeGreaterThan(1);
});
it('refreshes a restored draft to the host-resolved revision without removing the mention', async () => {
  const refreshed = { ...pin, revisionId: id(99), capabilityIds: [id(98)] };
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...detail,
    installation: {
      ...installation,
      effective: { versionId: detail.version.id, revisionId: id(99) }
    }
  });
  vi.mocked(applicationsApi.capabilities).mockResolvedValue([
    { ...capability, id: id(98), installationRevisionId: id(99) }
  ]);
  vi.mocked(applicationsApi.refreshSessionSelection).mockResolvedValue(refreshed);
  mount([pin]);
  await waitFor(() =>
    expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([refreshed])
  );
  expect(applicationsApi.refreshSessionSelection).toHaveBeenCalledWith(
    pin,
    expect.any(AbortSignal)
  );
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(accepted).toHaveBeenCalledWith([refreshed]));
});
it('keeps a draft intact if the host cannot map its old capabilities, then retries', async () => {
  const refreshed = { ...pin, revisionId: id(99), capabilityIds: [id(98)] };
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...detail,
    installation: {
      ...installation,
      effective: { versionId: detail.version.id, revisionId: id(99) }
    }
  });
  vi.mocked(applicationsApi.capabilities).mockResolvedValue([
    { ...capability, id: id(98), installationRevisionId: id(99) }
  ]);
  vi.mocked(applicationsApi.refreshSessionSelection).mockRejectedValue(new Error('offline'));
  mount([pin]);
  await screen.findAllByText('操作未完成，请刷新后重试。');
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([pin]);
  vi.mocked(applicationsApi.refreshSessionSelection).mockResolvedValue(refreshed);
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() =>
    expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([refreshed])
  );
});
it('blocks sending when capability lookup fails, retaining the selection and an actionable error', async () => {
  vi.mocked(applicationsApi.capabilities).mockRejectedValue(new Error('offline'));
  mount([pin]);
  fireEvent.click(screen.getByRole('button', { name: '选择应用' }));
  await screen.findAllByText('操作未完成，请刷新后重试。');
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() =>
    expect(vi.mocked(applicationsApi.capabilities).mock.calls.length).toBeGreaterThan(1)
  );
  expect(accepted).not.toHaveBeenCalled();
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([pin]);
});
it('does not merge two installations of the same application', async () => {
  const other = {
    ...installation,
    id: id(40),
    effective: { versionId: detail.version.id, revisionId: id(41) }
  };
  const otherCapability = {
    ...capability,
    id: id(42),
    installationId: other.id,
    installationRevisionId: id(41)
  };
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation, other]);
  vi.mocked(applicationsApi.installationDetail).mockImplementation(async (installationId) =>
    installationId === other.id ? { ...detail, installation: other } : detail
  );
  vi.mocked(applicationsApi.capabilities).mockImplementation(async (installationId) =>
    installationId === other.id ? [otherCapability] : [capability]
  );
  mount();
  fireEvent.click(screen.getByRole('button', { name: '选择应用' }));
  const fields = await screen.findAllByRole('checkbox', { name: '搜索资料' });
  fireEvent.click(fields[0]!);
  fireEvent.click(fields[1]!);
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([
    pin,
    { installationId: other.id, revisionId: id(41), capabilityIds: [otherCapability.id] }
  ]);
});
it('invalidates availability with the same query scope as application management', async () => {
  const view = mount([pin]);
  await waitFor(() => expect(applicationsApi.capabilities).toHaveBeenCalled());
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...detail,
    installation: {
      ...installation,
      desiredState: 'disabled',
      observedState: 'disabled',
      effective: null
    }
  });
  await act(async () => {
    await view.client.invalidateQueries({ queryKey: ['applications', 'local-owner:owner'] });
  });
  expect(await screen.findByText('所选应用已停用，请在应用设置中启用。')).toBeTruthy();
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([pin]);
});
it('keeps protocol discovery failures distinct from an empty installation inventory', async () => {
  vi.mocked(applicationsApi.installations).mockRejectedValueOnce(new Error('offline'));
  mount();
  fireEvent.click(screen.getByRole('button', { name: '选择应用' }));
  await screen.findByText('应用列表读取失败');
  expect(screen.queryByText('尚无已安装应用')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('checkbox', { name: '搜索资料' });
});
it('requires verified ready capabilities and allows instruction selection without a tool schema', () => {
  for (const changed of [
    { ...capability, installationRevisionId: id(90) },
    { ...capability, controlRevision: 999 },
    { ...capability, inputSchema: undefined },
    { ...capability, availability: { state: 'connection-required' as const, reason: '连接失效' } }
  ])
    expect(
      selectableApplicationCapabilities({ installation, detail, capabilities: [changed] })
    ).toEqual([]);
  expect(
    selectableApplicationCapabilities({ installation, detail, capabilities: [capability] })
  ).toEqual([capability]);
  const instruction = { ...capability, kind: 'instruction' as const, inputSchema: undefined };
  expect(
    selectableApplicationCapabilities({ installation, detail, capabilities: [instruction] })
  ).toEqual([instruction]);
});

it('opens the requested installation without selecting or authorizing capabilities', async () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: '从商店打开' }));
  await screen.findByRole('checkbox', { name: '搜索资料' });
  expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual([]);
  expect(accepted).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '显示所有应用' })).toBeTruthy();
});
