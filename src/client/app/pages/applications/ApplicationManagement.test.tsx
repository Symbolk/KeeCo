import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applicationsApi } from '@keeco/shared/api/applications';
import {
  applicationInstallationDetailFixture as detail,
  applicationCapabilityFixture as capability
} from '@keeco/shared/test/application-fixtures';
import { ApplicationManagement } from './ApplicationManagement';
vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: {
    capabilities: vi.fn(),
    permissionCapabilities: vi.fn(),
    versions: vi.fn().mockResolvedValue([])
  }
}));
vi.mock('./ApplicationConnections', () => ({ ApplicationConnections: () => null }));
vi.mock('./ApplicationInstallation', () => ({
  ApplicationInstallation: () => null,
  ApplicationInstall: () => null
}));
vi.mock('../../permissions/CapabilityAuthorizationPage', () => ({
  default: ({
    capabilityIds,
    systemScope
  }: {
    capabilityIds?: string[];
    systemScope?: boolean;
  }) => (
    <div aria-label="工具授权" data-system-scope={systemScope}>
      {capabilityIds?.join(',')}
    </div>
  )
}));
beforeEach(() => {
  vi.mocked(applicationsApi.versions).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount(selected = detail) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApplicationManagement
        detail={selected}
        installations={[detail.installation]}
        installationError={false}
        installationsLoading={false}
        scope={['fixture']}
        onRefresh={() => {}}
        onDetails={() => {}}
        onInstallation={() => {}}
      />
    </QueryClientProvider>
  );
}
it('shows current MCP tool permission controls and excludes instruction records', async () => {
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([
    capability,
    { ...capability, id: 'instruction', kind: 'instruction' }
  ]);
  mount();
  expect((await screen.findByLabelText('工具授权')).textContent).toBe(`app.${capability.id}`);
  expect(screen.getByLabelText('工具授权').getAttribute('data-system-scope')).toBe('true');
  expect(screen.queryByText(/授权 KeeCo 使用这些能力/)).toBeNull();
  expect(screen.queryByRole('link', { name: '查看能力与授权' })).toBeNull();
  expect(applicationsApi.permissionCapabilities).toHaveBeenCalledWith(
    detail.installation.id,
    expect.any(AbortSignal)
  );
});
it('shows an actionable empty state before a service exports tools', async () => {
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([]);
  mount();
  expect(await screen.findByText('连接服务并选择工具后，可在此管理权限')).toBeTruthy();
  expect(screen.queryByLabelText('工具授权')).toBeNull();
});

it('shows declared skills and publisher metadata without inventing individual enable controls or legal links', async () => {
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([]);
  const selected = structuredClone(detail);
  selected.version.definition.capabilities.push({
    key: 'library-docs',
    kind: 'instruction',
    title: 'Library docs',
    description: 'Look up current library documentation.',
    implementation: { component: 'docs', export: 'instruction' },
    permissionKeys: []
  });
  mount(selected);
  expect(screen.getByLabelText('技能').textContent).toContain('Library docs');
  expect(screen.getByLabelText('技能').textContent).toContain('随插件启用');
  expect(screen.getByLabelText('关于').textContent).toContain('Example');
  expect(screen.getByLabelText('关于').textContent).toContain('1.0.0');
  expect(screen.queryByRole('link', { name: '隐私政策' })).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
  await screen.findByText('连接服务并选择工具后，可在此管理权限');
});

it('keeps both agent and MCP permission controls in a mixed package', async () => {
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([capability]);
  const selected = structuredClone(detail);
  selected.version.definition.components.push({
    key: 'agent',
    driver: 'agent-adapter',
    adapter: 'codex',
    connection: 'agent'
  });
  mount(selected);
  await screen.findByText(`app.${capability.id}`);
  expect(screen.getAllByLabelText('工具授权')).toHaveLength(2);
  expect(
    screen.getByText('external.codex.run,external.codex.status,external.codex.reconcile')
  ).toBeTruthy();
});
it('loads actual tool permissions for a host application instead of showing only declarations', async () => {
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([capability]);
  const selected = structuredClone(detail);
  selected.version.definition.components = [
    { key: 'remote', driver: 'host', service: 'example.notes' }
  ];
  mount(selected);
  expect((await screen.findByLabelText('工具授权')).textContent).toBe(`app.${capability.id}`);
});
it('does not invent a permission switch for an instruction-only skill', () => {
  const selected = structuredClone(detail);
  selected.version.definition.components = [{ key: 'guide', driver: 'skill', entry: 'SKILL.md' }];
  selected.version.definition.capabilities = [
    {
      key: 'guide',
      kind: 'instruction',
      title: 'Guide',
      description: 'A method',
      permissionKeys: [],
      implementation: { component: 'guide', export: 'instruction' }
    }
  ];
  mount(selected);
  expect(
    screen.getByText(
      '此技能仅提供任务说明，无需单独授权。使用工具时，请在对应工具的设置中管理权限。'
    )
  ).toBeTruthy();
  expect(screen.queryByLabelText('工具授权')).toBeNull();
  expect(applicationsApi.capabilities).not.toHaveBeenCalled();
});

it('keeps permission history available when the installation is disabled and offline', async () => {
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([capability]);
  const disabled = structuredClone(detail);
  disabled.installation.desiredState = 'disabled';
  disabled.installation.observedState = 'disabled';
  disabled.installation.effective = null;
  mount(disabled);
  expect((await screen.findByLabelText('工具授权')).textContent).toContain(`app.${capability.id}`);
  expect(applicationsApi.capabilities).not.toHaveBeenCalled();
});
