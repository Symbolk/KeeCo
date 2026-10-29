import { formatFullDateTime } from '@keeco/shared/domain';
import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  selfSkillsApi,
  type TenantSkillView,
  type TenantSkillRevisionView,
  type SkillHubAcquisitionPreview,
  type SkillHubAcquisitionView,
  type SkillHubDetail,
  type SkillHubFilePreview,
  type SkillHubFilesystem,
  type SkillHubInstalledView,
  type SkillHubSearchPage
} from '@keeco/shared/api';
import { i18n } from '@keeco/shared/i18n';
import SkillsHubPage from './SkillsHubPage';
import DesktopWorkspace from '../workspace/DesktopWorkspace';

vi.mock('../desktop/DesktopHome', () => ({ default: () => <main aria-label="桌面" /> }));

const sharedMock = vi.hoisted(() => ({
  useSelfSkills: vi.fn(),
  useSelfSkillRevision: vi.fn(),
  useStandardPackageSkills: vi.fn()
}));

/** Hub transport: the real hooks + api mapping run against this router. */
const transport = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('@keeco/shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/api/client')>();
  return { ...actual, apiGet: transport.get, apiCommand: transport.command };
});

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: 'authenticated',
      user: { name: 'Tester', tenantId: 'tenant-1' }
    }),
    useCan: () => true
  };
});

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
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

// ---------------------------------------------------------------------------
// Skill Hub fixtures (discover / installed tabs) served by the transport mock.
// ---------------------------------------------------------------------------

const HUB_ASSET_ID = '0196e5f0-9abc-7abc-8def-0123456789ab';
const OTHER_ASSET_ID = '0196e5f1-9abc-7abc-8def-0123456789ab';
const HUB_ITEM_URL = `/api/v1/skills/hub/community/items/${HUB_ASSET_ID}`;

function hubSearchPage(overrides: Partial<SkillHubSearchPage> = {}): SkillHubSearchPage {
  return {
    sourceKey: 'community',
    page: 1,
    rows: 12,
    total: 2,
    items: [
      {
        sourceKey: 'community',
        remoteAssetId: HUB_ASSET_ID,
        name: { zh: '文档整理', en: 'word-processor' },

        description: '整理文档排版并批量转换。',
        publishSource: 'community',
        version: '1.2.0',
        lastModifiedAt: '2026-09-01T00:00:00Z',
        subscribeTimes: 12,
        tags: [{ label: '文档' }],
        installed: { skillId: 'skl_hub01', revisionId: 'srev_a', version: '1.2.0' }
      },
      {
        sourceKey: 'community',
        remoteAssetId: OTHER_ASSET_ID,
        name: 'spreadsheet',
        description: '表格批处理。',
        lastModifiedAt: null,
        subscribeTimes: 3,
        tags: [],
        installed: null
      }
    ],
    fetchedAt: '2026-09-30T00:00:00Z',
    stale: false,
    ...overrides
  };
}

function hubDetail(): SkillHubDetail {
  return {
    sourceKey: 'community',
    remoteAssetId: HUB_ASSET_ID,
    name: 'word-processor',
    description: '整理文档排版并批量转换。',
    publishSource: 'community',
    latestVersion: '1.3.0',
    lastModifiedAt: '2026-09-01T00:00:00Z',
    versions: [
      { version: '1.3.0', publishedAt: '2026-09-28T00:00:00Z', packageAvailable: false },
      {
        version: '1.2.0',
        changelog: '修复',
        publishedAt: '2026-09-01T00:00:00Z',
        packageAvailable: true
      }
    ],
    fetchedAt: '2026-09-30T00:00:00Z',
    stale: false,
    installed: { skillId: 'skl_hub01', revisionId: 'srev_a', version: '1.2.0' }
  };
}

function hubFilesystem(): SkillHubFilesystem {
  return {
    sourceKey: 'community',
    remoteAssetId: HUB_ASSET_ID,
    version: '1.2.0',
    entryPath: 'word-processor/SKILL.md',
    files: [
      { path: 'word-processor/SKILL.md', bytes: 420 },
      { path: 'word-processor/references/catalog.json', bytes: 96 }
    ],
    // Capability summary only — a URL here would leak upstream links.
    download: { kind: 'url', digest: null, bytes: null },
    fetchedAt: '2026-09-30T00:00:00Z',
    stale: false
  };
}

function hubPreview(
  overrides: Partial<SkillHubAcquisitionPreview> = {}
): SkillHubAcquisitionPreview {
  return {
    id: 'acq_0000000001',
    token: 'tok_preview00000001',
    status: 'previewed',
    sourceKey: 'community',
    remoteAssetId: HUB_ASSET_ID,
    requestedVersion: '1.2.0',
    actualVersion: '1.2.0',
    archiveDigest: `sha256:${'a'.repeat(64)}`,
    manifestDigest: null,
    entryContentDigest: null,
    integrity: 'snapshot',
    findings: [
      {
        code: 'unrelated_file',
        message: 'Entry unrelated/README.txt is not imported.',
        details: { path: 'unrelated/README.txt' },
        severity: 'info'
      }
    ],
    failure: null,
    installable: true,
    localSkillId: null,
    localRevisionId: null,
    publicationDigest: null,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
    entryHead: '---\nname: word-processor\n---\n\n# Word processor',
    files: [
      { path: 'SKILL.md', kind: 'instruction', sizeBytes: 42, digest: `sha256:${'b'.repeat(64)}` }
    ],
    alreadyInstalled: null,
    ...overrides
  };
}

function hubInstalledFixture() {
  return [
    {
      acquisitionId: 'acq_0000000001',
      sourceKey: 'community',
      remoteAssetId: HUB_ASSET_ID,
      version: '1.2.0',
      archiveDigest: `sha256:${'a'.repeat(64)}`,
      skill: {
        id: 'skl_hub01',
        key: `linkee.community.${HUB_ASSET_ID}`,
        name: '文档整理',
        status: 'active'
      },
      revisionId: 'srev_a',
      revision: { id: 'srev_a', status: 'ready', revoked: false },
      publicationDigest: null,
      installedAt: '2026-09-20T00:00:00Z'
    },
    {
      acquisitionId: 'acq_0000000002',
      sourceKey: 'community',
      remoteAssetId: OTHER_ASSET_ID,
      version: '0.9.0',
      archiveDigest: `sha256:${'c'.repeat(64)}`,
      skill: {
        id: 'skl_hub02',
        key: `linkee.community.${OTHER_ASSET_ID}`,
        name: '表格批处理',
        status: 'archived'
      },
      revisionId: 'srev_b',
      revision: { id: 'srev_b', status: 'ready', revoked: false },
      publicationDigest: null,
      installedAt: '2026-09-21T00:00:00Z'
    }
  ] satisfies SkillHubInstalledView[];
}

/** Mutable hub world the transport router serves for one test. */
const hub: {
  search: SkillHubSearchPage;
  detail: SkillHubDetail;
  filesystem: SkillHubFilesystem;
  file: SkillHubFilePreview;
  preview: SkillHubAcquisitionPreview;
  confirm: SkillHubAcquisitionView;
  installed: SkillHubInstalledView[];
  filesystemQueries: unknown[];
  fileQueries: unknown[];
} = {
  search: hubSearchPage(),
  detail: hubDetail(),
  filesystem: hubFilesystem(),
  file: { path: 'word-processor/SKILL.md', content: '---\nname: word-processor' },
  preview: hubPreview(),
  confirm: hubPreview({
    status: 'installed',
    localSkillId: 'skl_hub01',
    localRevisionId: 'srev_new1'
  }),
  installed: [],
  filesystemQueries: [],
  fileQueries: []
};

function resetHubWorld() {
  hub.search = hubSearchPage();
  hub.detail = hubDetail();
  hub.filesystem = hubFilesystem();
  hub.file = { path: 'word-processor/SKILL.md', content: '---\nname: word-processor' };
  hub.preview = hubPreview();
  hub.confirm = hubPreview({
    status: 'installed',
    localSkillId: 'skl_hub01',
    localRevisionId: 'srev_new1'
  });
  hub.installed = [];
  hub.filesystemQueries = [];
  hub.fileQueries = [];
  transport.get.mockClear();
  transport.command.mockClear();
  transport.get.mockImplementation(async (path: string, options?: { query?: unknown }) => {
    if (path === '/api/v1/skills/hub/sources')
      return { data: [{ key: 'community', origin: 'https://linkee.ac.cn' }] };
    if (path === '/api/v1/skills/hub/installed') return { data: hub.installed };
    if (path === `${HUB_ITEM_URL}/filesystem`) {
      hub.filesystemQueries.push(options?.query);
      return { data: hub.filesystem };
    }
    if (path === `${HUB_ITEM_URL}/file`) {
      hub.fileQueries.push(options?.query);
      return { data: hub.file };
    }
    if (path === HUB_ITEM_URL) return { data: hub.detail };
    throw new Error(`unexpected GET ${path}`);
  });
  transport.command.mockImplementation(async (path: string, _body?: unknown) => {
    if (path === '/api/v1/skills/hub/search') return { data: hub.search };
    if (path === '/api/v1/skills/hub/acquisitions/preview') return { data: hub.preview };
    if (path === '/api/v1/skills/hub/acquisitions') return { data: hub.confirm };
    if (path === '/api/v1/skills/hub/use-facts') return { data: { result: 'created' } };
    throw new Error(`unexpected POST ${path}`);
  });
}

function renderSkillsHub(path = '/skills', embedded = false, desktop = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const routes = [
    { path: '/market/skills', element: <SkillsHubPage embedded /> },
    { path: '/session', element: <div /> }
  ];
  const router = desktop
    ? createMemoryRouter(
        [
          {
            element: (
              <>
                <DesktopWorkspace routes={routes} />
                <LocationProbe />
              </>
            ),
            children: routes
          }
        ],
        { initialEntries: [path] }
      )
    : null;
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        {router ? (
          <RouterProvider router={router} />
        ) : (
          <MemoryRouter initialEntries={[path]}>
            <SkillsHubPage embedded={embedded} />
            <LocationProbe />
          </MemoryRouter>
        )}
      </AntdApp>
    </QueryClientProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      <output data-testid="origin">{JSON.stringify(location.state?.marketReturnTo)}</output>
    </>
  );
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
    resetHubWorld();
    vi.spyOn(selfSkillsApi, 'readSkillAsset').mockResolvedValue('# 技能说明\n\n仅依据提供的材料。');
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
    expect(screen.queryByText('ops.weekly-digest')).toBeNull();
    expect(screen.getAllByText('可用')).toHaveLength(2);
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(2);
    // The demand rail keeps the skills feedback entry on the hub page.
    expect(screen.getByText('需要新的技能?')).toBeTruthy();
  });

  it('filters by category metadata and retains the category when language changes', async () => {
    const writing = skillFixture({
      i18n: {
        defaultLocale: 'zh-CN',
        translations: {
          'zh-CN': { 'tags.0': '写作' },
          en: { 'tags.0': 'Writing' }
        }
      }
    });
    sharedMock.useSelfSkills.mockReturnValue({
      data: [writing, skillFixture({ id: 'skill-2', name: '另一技能' })],
      isLoading: false,
      error: null
    });
    const { container } = renderSkillsHub('/market/skills', true);
    expect(screen.queryByRole('option', { name: 'invoke' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: '写作' }));
    expect(container.querySelectorAll('.catalog-item')).toHaveLength(1);
    expect(container.querySelector('.catalog-item__tag')?.textContent).toBe('写作');
    try {
      await i18n.changeLanguage('en-US');
      await waitFor(() =>
        expect(screen.getByRole('option', { name: 'Writing' }).getAttribute('aria-selected')).toBe(
          'true'
        )
      );
      expect(container.querySelectorAll('.catalog-item')).toHaveLength(1);
      expect(container.querySelector('.catalog-item__tag')?.textContent).toBe('Writing');
    } finally {
      await i18n.changeLanguage('zh-CN');
    }
  });

  it('filters catalog cards by keyword', () => {
    const { container } = renderSkillsHub();

    const search = screen.getByPlaceholderText('搜索技能名称或用途') as HTMLInputElement;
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
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(3);
    fireEvent.click(screen.getByRole('option', { name: 'Agent Plugins' }));
    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(1);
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
    fireEvent.click(screen.getByRole('link', { name: '查看周报摘要技能' }));
    expect(await screen.findByRole('dialog', { name: '周报摘要技能' })).toBeTruthy();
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

  it('sorts and switches the embedded market catalog layout', async () => {
    const { container } = renderSkillsHub('/market/skills', true);
    const grid = container.querySelector('.skills-hub-grid');

    expect(grid?.getAttribute('data-layout')).toBe('grid');
    fireEvent.click(screen.getByRole('button', { name: '技能目录显示选项' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '名称排序' }));
    expect(
      Array.from(grid?.querySelectorAll('.catalog-item__title') ?? []).map(
        (item) => item.textContent
      )
    ).toEqual(['会议纪要技能', '周报摘要技能']);
    fireEvent.click(screen.getByRole('button', { name: '技能目录显示选项' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '列表' }));
    expect(grid?.getAttribute('data-layout')).toBe('list');
  });

  it('opens a skill detail drawer from the marketplace search query', async () => {
    renderSkillsHub('/market/skills?skill=skill-1');

    expect(await screen.findByRole('dialog', { name: '周报摘要技能' })).toBeTruthy();
  });

  it('shows the actual instruction body and file list without exposing locator metadata', async () => {
    const readAsset = vi.spyOn(selfSkillsApi, 'readSkillAsset').mockResolvedValue('# body');
    renderSkillsHub();

    fireEvent.click(screen.getByRole('link', { name: '查看周报摘要技能' }));
    expect(await screen.findByRole('dialog', { name: '周报摘要技能' })).toBeTruthy();

    expect(await screen.findByRole('heading', { name: 'body' })).toBeTruthy();
    expect(readAsset).toHaveBeenCalledWith('sha256:entry');
    expect(screen.queryByText('sha256:manifest')).toBeNull();
    expect(screen.getByText('references/format.md')).toBeTruthy();
    expect(screen.getByText('参考 · 512 B')).toBeTruthy();
    expect(screen.queryByText(/agent\.manage 权限/)).toBeNull();
  });

  it('renders an inline instruction verbatim without fetching or stripping its content', async () => {
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: skillRevisionFixture({
        manifest: {
          schemaVersion: 'skill-manifest.tlaic.io/v1',
          instructionTemplate: '# 原始说明\n\n用户提供的 id 和 sha256 字段需要保留。',
          inputSchemaDigest: 'sha256:in',
          outputSchemaDigest: 'sha256:out',
          operations: [],
          pluginKeys: []
        }
      }),
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    renderSkillsHub();
    fireEvent.click(screen.getByRole('link', { name: '查看周报摘要技能' }));
    expect(await screen.findByRole('heading', { name: '原始说明' })).toBeTruthy();
    expect(screen.getByText('用户提供的 id 和 sha256 字段需要保留。')).toBeTruthy();
    expect(selfSkillsApi.readSkillAsset).not.toHaveBeenCalled();
    expect(screen.queryByText('sha256:manifest')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 「发现」/「已安装」 — the Skill Hub halves, driven through the real hooks
  // and api mapping over the transport mock.
  // -------------------------------------------------------------------------

  it('discover: shows the unconfigured state from the actual source problem code', async () => {
    transport.get.mockRejectedValue(
      new ApiError(404, 'No hub source is configured.', {
        error: { code: 'hub_source_not_configured', message: 'No hub source is configured.' }
      })
    );
    renderSkillsHub('/market/skills?tab=discover', true, true);
    expect(await screen.findByText('尚未配置任何技能来源')).toBeTruthy();
    expect(
      transport.command.mock.calls.filter(([path]) => path === '/api/v1/skills/hub/search')
    ).toHaveLength(0);
    expect(screen.getByTestId('location').textContent).toContain('/market/skills?tab=discover');
  });

  it('renders community translations and token failures in the selected language', async () => {
    hub.search.items[0]!.i18n = {
      defaultLocale: 'zh-CN',
      translations: { 'en-US': { name: 'Community writer' } }
    };
    const error = new ApiError(401, 'Original upstream detail', {
      error: { code: 'hub_unauthorized' }
    });
    try {
      await i18n.changeLanguage('en-US');
      renderSkillsHub('/skills?tab=discover');
      expect(await screen.findByText('Community writer')).toBeTruthy();
      expect(error.message).toBe(
        'The community credentials or token are invalid. Configure them again.'
      );
      await i18n.changeLanguage('zh-CN');
      expect(error.message).toBe('社区凭据或 Token 已失效，请重新配置。');
    } finally {
      await i18n.changeLanguage('zh-CN');
    }
  });

  it('discover: searches the configured source and marks locally installed items', async () => {
    renderSkillsHub('/skills?tab=discover');
    expect(await screen.findByText('文档整理')).toBeTruthy();
    // The search rode the POST surface with the effective source + paging.
    await waitFor(() =>
      expect(transport.command).toHaveBeenCalledWith('/api/v1/skills/hub/search', {
        sourceKey: 'community',
        page: 1,
        rows: 12,
        uninstalledOnly: true
      })
    );
    // Installed state is a local receipt — never the upstream counter.
    expect(screen.getByText('已安装 · v1.2.0')).toBeTruthy();
    expect(screen.getByText(/订阅 12 次/)).toBeTruthy();
    // Only the installed item offers 使用.
    expect(screen.getAllByRole('button', { name: '使用' })).toHaveLength(1);
    expect(screen.getByText('spreadsheet')).toBeTruthy();
    // No stale-cache warning for a fresh page.
    expect(screen.queryByText(/上游暂时不可用/)).toBeNull();
  });

  it('discover: shows the stale-cache warning instead of hiding degraded data', async () => {
    hub.search = hubSearchPage({ stale: true, fetchedAt: '2026-09-29T08:00:00Z' });
    renderSkillsHub('/skills?tab=discover');
    expect(
      await screen.findByText(
        `上游暂时不可用，正在显示 ${formatFullDateTime('2026-09-29T08:00:00Z')} 的缓存结果。`
      )
    ).toBeTruthy();
  });

  it('discover: 使用 records discovery and carries the pair into a Session', async () => {
    renderSkillsHub('/skills?tab=discover');
    fireEvent.click(await screen.findByRole('button', { name: '使用' }));
    await waitFor(() =>
      expect(transport.command).toHaveBeenCalledWith('/api/v1/skills/hub/use-facts', {
        skillId: 'skl_hub01',
        revisionId: 'srev_a',
        useKind: 'discovered'
      })
    );
    expect(screen.getByTestId('location').textContent).toBe('/session');
  });

  it('returns an agent-requested skill to the originating conversation without auto-submitting', async () => {
    const sessionId = '019a0000-0000-7000-8000-000000000001';
    renderSkillsHub('/skills?tab=discover&hubSession=' + sessionId);
    fireEvent.click(await screen.findByRole('button', { name: '使用' }));
    expect(screen.getByTestId('location').textContent).toBe('/session/' + sessionId);
  });

  it('discover: the item drawer serves versions, files and previews without upstream links', async () => {
    renderSkillsHub('/skills?tab=discover');
    // Open the row directly (word-processor).
    fireEvent.click(await screen.findByRole('link', { name: '查看文档整理' }));
    expect(await screen.findByRole('dialog', { name: 'word-processor' })).toBeTruthy();
    // The version picker skips the unavailable latest (1.3.0) for 1.2.0.
    expect(await screen.findByRole('button', { name: '获取 v1.2.0' })).toBeTruthy();
    // The filesystem view was fetched for exactly that version…
    await waitFor(() => expect(hub.filesystemQueries).toContainEqual({ version: '1.2.0' }));
    expect(screen.getByText('word-processor/SKILL.md')).toBeTruthy();
    expect(screen.getByText('word-processor/references/catalog.json')).toBeTruthy();
    // …and never leaked a download URL.
    expect(document.body.textContent).not.toContain('/download');
    // File preview goes through the backend route with version + path.
    fireEvent.click(screen.getByText('word-processor/SKILL.md'));
    await waitFor(() =>
      expect(hub.fileQueries).toContainEqual({
        version: '1.2.0',
        path: 'word-processor/SKILL.md'
      })
    );
    expect(await screen.findByText(/name: word-processor/)).toBeTruthy();
  });

  it.each([
    ['snapshot', '未声明发布摘要，仅记录下载快照'],
    ['declared', '声明的发布摘要']
  ] as const)(
    'discover: %s preview → confirm installs through the server exchange',
    async (integrity, label) => {
      hub.preview = hubPreview({ integrity });
      renderSkillsHub('/skills?tab=discover');
      fireEvent.click(await screen.findByRole('link', { name: '查看文档整理' }));
      fireEvent.click(await screen.findByRole('button', { name: '获取 v1.2.0' }));
      await waitFor(() =>
        expect(transport.command).toHaveBeenCalledWith('/api/v1/skills/hub/acquisitions/preview', {
          sourceKey: 'community',
          remoteAssetId: HUB_ASSET_ID,
          version: '1.2.0'
        })
      );
      // The preflight verdict is shown, findings included.
      expect(await screen.findByText('安装预检')).toBeTruthy();
      expect(screen.getByText('文件 unrelated/README.txt 不在技能目录内，不会导入。')).toBeTruthy();
      expect(screen.getByText(/共 1 个文件/)).toBeTruthy();
      expect(screen.getByText(new RegExp(`完整性依据：${label}`))).toBeTruthy();
      expect(await screen.findByText(/name: word-processor/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '确认安装' }));
      await waitFor(() =>
        expect(transport.command).toHaveBeenCalledWith('/api/v1/skills/hub/acquisitions', {
          acquisitionId: 'acq_0000000001',
          token: 'tok_preview00000001'
        })
      );
      expect(await screen.findByText('已安装 v1.2.0；可在「已安装」中使用。')).toBeTruthy();
      // Confirming invalidates the live search so install badges refresh.
      await waitFor(() =>
        expect(
          transport.command.mock.calls.filter(([path]) => path === '/api/v1/skills/hub/search')
        ).toHaveLength(2)
      );
    }
  );

  it('discover: an uninstallable preview keeps 确认安装 disabled and says why', async () => {
    hub.preview = hubPreview({
      installable: false,
      findings: [
        {
          code: 'entry_too_large',
          message: 'SKILL.md exceeds the local import bound.',
          details: { bytes: 65537, limit: 65536 },
          severity: 'blocking'
        }
      ]
    });
    renderSkillsHub('/skills?tab=discover');
    fireEvent.click(await screen.findByRole('link', { name: '查看文档整理' }));
    fireEvent.click(await screen.findByRole('button', { name: '获取 v1.2.0' }));
    expect(await screen.findByText('预检未通过，无法安装此版本。')).toBeTruthy();
    expect(screen.getByText('SKILL.md 为 65537 字节，导入上限为 65536 字节。')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: '确认安装' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
  });

  it('installed: lists local receipts and launches the active skill into a Session', async () => {
    hub.installed = hubInstalledFixture();
    renderSkillsHub('/skills?tab=installed');
    expect(await screen.findByText('文档整理')).toBeTruthy();
    expect(screen.queryByText(`激活键 linkee.community.${HUB_ASSET_ID}`)).toBeNull();
    expect(screen.queryByText(/srev_a/)).toBeNull();
    expect(screen.getByText(/^v1\.2\.0 · /)).toBeTruthy();
    expect(screen.getByText('可使用')).toBeTruthy();
    expect(screen.queryByText('技能已归档')).toBeNull();
    // Uninstalled receipts are hidden; the active skill can launch. The launch
    // button is a two-CJK primary button — AntD renders its label with the
    // typographic auto-space ("使 用"), so match both spellings.
    const launchButtons = screen.getAllByRole('button', { name: /^使\s*用$/ });
    expect(launchButtons).toHaveLength(1);
    fireEvent.click(launchButtons[0]!);
    await waitFor(() =>
      expect(transport.command).toHaveBeenCalledWith('/api/v1/skills/hub/use-facts', {
        skillId: 'skl_hub01',
        revisionId: 'srev_a',
        useKind: 'discovered'
      })
    );
    expect(screen.getByTestId('location').textContent).toBe('/session');
  });

  it('keeps an installed community skill manageable after a local optimization creates another revision', async () => {
    hub.installed = hubInstalledFixture();
    hub.installed[0]!.skill!.latestRevisionId = 'locally-optimized-revision';
    renderSkillsHub('/skills?tab=installed');
    expect(await screen.findByText('文档整理')).toBeTruthy();
    expect(screen.getByRole('button', { name: '卸载' })).toBeTruthy();
  });

  it('keeps discovery and installed skills reachable in the actual embedded market page', async () => {
    hub.installed = hubInstalledFixture();
    renderSkillsHub('/market/skills?tab=discover', true, true);
    expect(await screen.findByPlaceholderText('搜索远程技能')).toBeTruthy();
    expect(screen.queryByText('周报摘要技能')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '已安装' }));
    expect(await screen.findByText('文档整理')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/market/skills?tab=installed');
    expect(screen.queryByText(/srev_a/)).toBeNull();
    expect(screen.getByText(`linkee.community.${HUB_ASSET_ID}`)).toBeTruthy();
    expect(screen.getByText('周报摘要技能')).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
    expect(await screen.findByPlaceholderText('搜索远程技能')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/market/skills?tab=browse');
  });

  it('does not label a missing local skill as usable or expose its remote identifier', async () => {
    hub.installed = [{ ...hubInstalledFixture()[0]!, skill: null, revisionId: null }];
    renderSkillsHub('/market/skills?tab=installed', true);
    expect(await screen.findByText('技能不可用')).toBeTruthy();
    expect(screen.getByText('不可使用')).toBeTruthy();
    expect(screen.queryByText(HUB_ASSET_ID)).toBeNull();
    expect((screen.getByRole('button', { name: /^使\s*用$/ }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it.each([
    { revision: { id: 'srev_a', status: 'ready', revoked: true }, label: '版本已撤销' },
    { revision: { id: 'srev_a', status: 'needs_resolution', revoked: false }, label: '不可使用' },
    { revision: null, label: '不可使用' },
    { revision: { id: 'another-pin', status: 'ready', revoked: false }, label: '不可使用' }
  ] as const)(
    'does not launch an unavailable installed revision: $label',
    async ({ revision, label }) => {
      hub.installed = [{ ...hubInstalledFixture()[0]!, revision }];
      renderSkillsHub('/market/skills?tab=installed', true);
      expect(await screen.findByText('文档整理')).toBeTruthy();
      expect(screen.getByText(label)).toBeTruthy();
      const launch = screen.getByRole('button', { name: /^使\s*用$/ });
      expect((launch as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(launch);
      expect(transport.command).not.toHaveBeenCalled();
      expect(screen.queryByText(/srev_a|another-pin|sha256|acq_/)).toBeNull();
    }
  );

  it('installed: 查看技能 routes to the market skill detail page', async () => {
    hub.installed = hubInstalledFixture();
    renderSkillsHub('/market/skills?tab=installed&keyword=文档', true);
    // Open the active skill row directly.
    fireEvent.click((await screen.findAllByRole('link', { name: /查看/ }))[0]!);
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/market/skill?id=skl_hub01')
    );
    expect(JSON.parse(screen.getByTestId('origin').textContent ?? '{}')).toMatchObject({
      pathname: '/market/skills',
      search: '?tab=installed&keyword=文档'
    });
  });

  it('installed: explains the empty state and points to discover', async () => {
    sharedMock.useSelfSkills.mockReturnValue({ data: [], isLoading: false, error: null });
    renderSkillsHub('/skills?tab=installed');
    expect(await screen.findByText('暂无已安装技能')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '浏览技能' }));
    expect(await screen.findByPlaceholderText('搜索远程技能')).toBeTruthy();
  });
  it('merges local skills with source receipts by authoritative ID while keeping same-name skills', async () => {
    hub.installed = hubInstalledFixture();
    const acquired = hub.installed[0]!.skill!;
    sharedMock.useSelfSkills.mockReturnValue({
      data: [
        acquired,
        skillFixture({ name: acquired.name }),
        skillFixture({ id: 'archived', name: '已归档技能', status: 'archived' })
      ],
      isLoading: false,
      error: null
    });
    renderSkillsHub('/market/skills', true);
    await screen.findByRole('button', { name: '卸载' });
    expect(screen.getAllByText('文档整理')).toHaveLength(2);
    expect(screen.queryByText('已归档技能')).toBeNull();
    expect(screen.queryByText('暂无已安装技能')).toBeNull();
  });

  it('filters local and acquired entries together and preserves search across browse', async () => {
    hub.installed = hubInstalledFixture();
    renderSkillsHub('/market/skills?keyword=文档', true);
    await screen.findByText('文档整理');
    expect(screen.queryByText('周报摘要技能')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
    fireEvent.click(screen.getByRole('tab', { name: '已安装' }));
    expect(await screen.findByText('文档整理')).toBeTruthy();
    expect(screen.queryByText('周报摘要技能')).toBeNull();
    expect(screen.getByTestId('location').textContent).toContain('keyword=%E6%96%87%E6%A1%A3');
  });
  it('sorts local and acquired skills in one list', async () => {
    hub.installed = [hubInstalledFixture()[0]!];
    hub.installed[0]!.skill!.name = 'Alpha';
    sharedMock.useSelfSkills.mockReturnValue({
      data: [skillFixture({ name: 'Zulu' })],
      isLoading: false,
      error: null
    });
    const { container } = renderSkillsHub('/market/skills?sort=name&layout=list', true);
    await screen.findByRole('button', { name: '卸载' });
    const cards = container.querySelectorAll('.skills-hub-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain('Alpha');
    expect(cards[1]!.textContent).toContain('Zulu');
    expect(container.querySelectorAll('.skills-hub-grid')).toHaveLength(1);
    expect(container.querySelector('.skills-hub-grid')?.getAttribute('data-layout')).toBe('list');
  });

  it('keeps acquired skills visible when the local catalog fails', async () => {
    hub.installed = hubInstalledFixture();
    sharedMock.useSelfSkills.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new ApiError(503, 'local catalog unavailable'),
      refetch: vi.fn()
    });
    renderSkillsHub('/market/skills', true);
    expect(await screen.findByText('文档整理')).toBeTruthy();
    expect(screen.queryByText('暂无已安装技能')).toBeNull();
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  });
});
