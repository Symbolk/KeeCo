import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  tenantSkillsApi,
  type TenantSkillView,
  type TenantSkillRevisionView
} from '@tlaic/shared/api';
import { formatFullDateTime } from '@tlaic/shared/domain';
import SkillsHubPage from './SkillsHubPage';

const sharedMock = vi.hoisted(() => ({
  useSelfSkills: vi.fn(),
  useSelfSkillRevision: vi.fn(),
  useStandardPackageSkills: vi.fn()
}));

vi.mock('@tlaic/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: 'authenticated',
      user: { name: 'Tester', tenantId: 'tenant-1' }
    }),
    useCan: () => true
  };
});

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    useSelfSkills: sharedMock.useSelfSkills,
    useSelfSkillRevision: sharedMock.useSelfSkillRevision,
    useStandardPackageSkills: sharedMock.useStandardPackageSkills
  };
});

vi.mock('../guestAccess', () => ({
  GuestAccessEmpty: () => null,
  useSignedIn: () => true
}));

function skillFixture(overrides: Partial<TenantSkillView> = {}): TenantSkillView {
  return {
    id: 'skill-1',
    tenantId: 'tenant-1',
    name: '周报摘要技能',
    description: '把本周的工作记录整理成结构化周报。',
    status: 'active',
    latestRevisionId: 'revision-1',
    latestRevisionNumber: 2,
    latestRevisionDigest: 'sha256:abc',
    latestRevisionStatus: 'ready',
    latestRevisionRevoked: false,
    key: 'ops.weekly-digest',
    operations: ['invoke', 'summarize'],
    createdAt: '2026-08-01T08:00:00Z',
    updatedAt: '2026-08-10T08:00:00Z',
    ...overrides
  };
}

function skillRevisionFixture(
  overrides: Partial<TenantSkillRevisionView> = {}
): TenantSkillRevisionView {
  return {
    id: 'revision-1',
    tenantId: 'tenant-1',
    skillId: 'skill-1',
    revisionNumber: 2,
    status: 'ready',
    manifest: {
      schemaVersion: 'skill-manifest.tlaic.io/v2',
      entry: 'SKILL.md',
      inputSchemaDigest: 'sha256:in',
      outputSchemaDigest: 'sha256:out',
      pluginKeys: ['web_search.query'],
      operations: ['invoke', 'summarize'],
      assets: [
        {
          path: 'SKILL.md',
          kind: 'instruction',
          mediaType: 'text/markdown',
          contentDigest: 'sha256:entry',
          sizeBytes: 2048
        },
        {
          path: 'references/format.md',
          kind: 'reference',
          mediaType: 'text/markdown',
          contentDigest: 'sha256:ref',
          sizeBytes: 512
        }
      ]
    },
    manifestDigest: 'sha256:manifest',
    revoked: false,
    createdAt: '2026-08-10T08:00:00Z',
    ...overrides
  };
}

function renderSkillsHub(path = '/skills', embedded = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <SkillsHubPage embedded={embedded} />
          <LocationProbe />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

describe('SkillsHubPage', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    sharedMock.useSelfSkills.mockReturnValue({
      data: [
        skillFixture(),
        skillFixture({
          id: 'skill-2',
          name: '会议纪要技能',
          key: 'ops.meeting-notes',
          description: '把录音转写整理为会议纪要。',
          latestRevisionId: 'revision-2',
          latestRevisionNumber: 1,
          operations: ['summarize']
        })
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: skillRevisionFixture(),
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useStandardPackageSkills.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the tenant skill catalog with L0 metadata cards', () => {
    const { container } = renderSkillsHub();

    expect(screen.getByText('周报摘要技能')).toBeTruthy();
    expect(screen.getByText('会议纪要技能')).toBeTruthy();
    expect(screen.getByText('ops.weekly-digest')).toBeTruthy();
    expect(screen.getAllByText('可用')).toHaveLength(2);
    expect(screen.getByText(`v2 · ${formatFullDateTime('2026-08-10T08:00:00Z')}`)).toBeTruthy();
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(2);
    // The demand rail keeps the skills feedback entry on the hub page.
    expect(screen.getByText('需要新的技能?')).toBeTruthy();
  });

  it('filters catalog cards by keyword', () => {
    const { container } = renderSkillsHub();

    const search = screen.getByPlaceholderText('搜索名称、激活键或操作') as HTMLInputElement;
    fireEvent.change(search, { target: { value: '周报' } });
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(1);
    expect(screen.getByText('周报摘要技能')).toBeTruthy();
    expect(screen.queryByText('会议纪要技能')).toBeNull();

    fireEvent.change(search, { target: { value: 'summarize' } });
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(2);
  });

  it('shows imported Agent Plugins skills as package entries without claiming they are loadable', () => {
    sharedMock.useStandardPackageSkills.mockReturnValue({
      data: [
        {
          packageId: 'package-1',
          packageKey: 'research-kit',
          packageDigest: 'sha256:abc',
          componentId: 'skill:research',
          name: '研究技能',
          description: '整理资料并形成摘要。',
          version: '2.0.0',
          importedAt: '2026-08-11T08:00:00Z',
          availability: 'package-only'
        }
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const { container } = renderSkillsHub('/market/skills', true);
    expect(screen.getByText('研究技能')).toBeTruthy();
    expect(screen.getByText('已导入 · 尚不可加载')).toBeTruthy();
    expect(container.querySelectorAll('.aaas-plugin-card')).toHaveLength(3);
    fireEvent.click(screen.getByRole('option', { name: 'Agent Plugins' }));
    expect(container.querySelectorAll('.aaas-plugin-card')).toHaveLength(1);
  });

  it('shows one source-aware card for a published package skill and opens its skill revision', async () => {
    sharedMock.useStandardPackageSkills.mockReturnValue({
      data: [
        {
          packageId: 'package-1',
          packageKey: 'weekly-kit',
          packageDigest: 'sha256:abc',
          componentId: 'skill:weekly',
          name: '周报摘要技能',
          description: '把本周的工作记录整理成结构化周报。',
          version: '2.0.0',
          importedAt: '2026-08-11T08:00:00Z',
          availability: 'published',
          skillId: 'skill-1',
          revisionId: 'revision-1'
        }
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const { container } = renderSkillsHub();
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(2);
    expect(screen.getByText('已发布 · 可绑定')).toBeTruthy();
    expect(screen.getByRole('button', { name: '来源包' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '查看技能' }));
    expect(await screen.findByText('周报摘要技能 · 技能详情')).toBeTruthy();
  });

  it('links a package skill to its exact source revision', () => {
    sharedMock.useStandardPackageSkills.mockReturnValue({
      data: [
        {
          packageId: 'package-v1',
          packageKey: 'weekly-kit',
          packageDigest: 'sha256:abc',
          componentId: 'skill:weekly',
          name: '周报摘要技能',
          description: '',
          version: '1.0.0',
          importedAt: '2026-08-11T08:00:00Z',
          availability: 'published',
          skillId: 'skill-1',
          revisionId: 'revision-1'
        }
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    renderSkillsHub();
    fireEvent.click(screen.getByRole('button', { name: '来源包' }));
    expect(screen.getByTestId('location').textContent).toBe(
      '/market/plugin?id=weekly-kit&sourceId=agent-plugins&packageId=package-v1'
    );
  });

  it('sorts and switches the embedded market catalog layout', () => {
    const { container } = renderSkillsHub('/market/skills', true);
    const grid = container.querySelector('.aaas-plugin-grid');

    expect(grid?.getAttribute('data-layout')).toBe('list');
    fireEvent.change(screen.getByRole('combobox', { name: '技能目录排序' }), {
      target: { value: 'name' }
    });
    expect(
      Array.from(grid?.querySelectorAll('.catalog-item__title') ?? []).map(
        (item) => item.textContent
      )
    ).toEqual(['会议纪要技能', '周报摘要技能']);
    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(grid?.getAttribute('data-layout')).toBe('grid');
  });

  it('opens a skill detail drawer from the marketplace search query', async () => {
    renderSkillsHub('/market/skills?skill=skill-1');

    expect(await screen.findByText('周报摘要技能 · 技能详情')).toBeTruthy();
  });

  it('shows revision metadata in the detail drawer without reading asset bodies', async () => {
    const readAsset = vi.spyOn(tenantSkillsApi, 'readSkillAsset').mockResolvedValue('# body');
    renderSkillsHub();

    fireEvent.click(screen.getAllByRole('button', { name: '查看详情' })[0]!);
    expect(await screen.findByText('周报摘要技能 · 技能详情')).toBeTruthy();

    expect(await screen.findByText('sha256:manifest')).toBeTruthy();
    expect(await screen.findAllByText('invoke')).toHaveLength(2);
    expect(screen.getByText('references/format.md')).toBeTruthy();
    expect(screen.getByText('参考 · 512 B')).toBeTruthy();
    // L0 surface: metadata only — the asset body channel is never touched.
    expect(readAsset).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText(/agent\.manage 权限/)).toBeTruthy());
  });
});
