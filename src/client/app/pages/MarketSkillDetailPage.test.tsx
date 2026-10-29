import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenantSkillView, TenantSkillRevisionView } from '@keeco/shared/api';
import MarketSkillDetailPage from './MarketSkillDetailPage';
import { ApiError } from '@keeco/shared/api';

const sharedMock = vi.hoisted(() => ({
  useSelfSkill: vi.fn(),
  useSelfSkillRevision: vi.fn(),
  useSelfSkillAsset: vi.fn(),
  recordDiscovery: vi.fn()
}));

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: 'authenticated',
      user: { name: 'Tester' }
    }),
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: vi.fn(),
      closeLogin: vi.fn()
    })
  };
});

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useSelfSkill: sharedMock.useSelfSkill,
    useSelfSkillRevision: sharedMock.useSelfSkillRevision,
    useSelfSkillAsset: sharedMock.useSelfSkillAsset,
    useRecordSkillDiscovery: () => ({ mutate: sharedMock.recordDiscovery })
  };
});

function skill(): TenantSkillView {
  return {
    id: 'skill-1',
    tenantId: 'tenant-1',
    canManage: true,
    name: '费用报销材料初审',
    description: '审核报销材料是否齐全。',
    status: 'active',
    latestRevisionId: 'revision-1',
    latestRevisionNumber: 1,
    latestRevisionStatus: 'ready',
    latestRevisionRevoked: false,
    key: 'enterprise-office.expense-review',
    operations: ['check', 'recommend'],
    createdAt: '2026-08-01T08:00:00Z',
    updatedAt: '2026-08-17T08:57:50Z'
  };
}

function skillRevision(): TenantSkillRevisionView {
  return {
    id: 'revision-1',
    tenantId: 'tenant-1',
    skillId: 'skill-1',
    revisionNumber: 1,
    status: 'ready',
    manifest: {
      schemaVersion: 'skill-manifest.tlaic.io/v2',
      entry: 'SKILL.md',
      inputSchemaDigest: 'sha256:in',
      outputSchemaDigest: 'sha256:out',
      operations: ['check', 'recommend'],
      assets: [
        {
          path: 'SKILL.md',
          kind: 'instruction',
          mediaType: 'text/markdown',
          contentDigest: 'sha256:entry',
          sizeBytes: 1967
        },
        {
          path: 'references/expense-review-checklist.md',
          kind: 'reference',
          mediaType: 'text/markdown',
          contentDigest: 'sha256:ref',
          sizeBytes: 976
        }
      ]
    },
    revoked: false,
    createdAt: '2026-08-17T08:57:50Z'
  };
}

function renderDetail(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <MarketSkillDetailPage />
          <LocationProbe />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{location.pathname}</output>
      <output data-testid="selection">{JSON.stringify(location.state)}</output>
    </>
  );
}

describe('MarketSkillDetailPage', () => {
  beforeEach(() => {
    sharedMock.recordDiscovery.mockClear();
    sharedMock.useSelfSkill.mockReturnValue({
      data: skill(),
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: skillRevision(),
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillAsset.mockReturnValue({
      data: '# 报销审核\n\n检查发票是否齐全。',
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('reports revision failures and retries instead of displaying an empty description', () => {
    const refetch = vi.fn();
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new ApiError(503, 'Revision unavailable'),
      refetch
    });
    renderDetail('/market/skill?id=skill-1');
    expect(screen.getByText('依赖服务暂不可用')).toBeTruthy();
    expect(screen.queryByText('暂无说明')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('keeps the selected file when returning from management to the document', async () => {
    renderDetail('/market/skill?id=skill-1&file=references%2Fexpense-review-checklist.md');
    const file = screen.getByRole('article', { name: 'expense-review-checklist.md 文件内容' });
    fireEvent.click(screen.getByRole('button', { name: '管理' }));
    expect(
      screen.queryByRole('article', { name: 'expense-review-checklist.md 文件内容' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '技能详情' }));
    expect(
      await screen.findByRole('article', { name: 'expense-review-checklist.md 文件内容' })
    ).toBe(file);
  });

  it('withholds management unless the server grants it', () => {
    sharedMock.useSelfSkill.mockReturnValue({
      data: { ...skill(), canManage: false },
      isLoading: false,
      error: null
    });
    renderDetail('/market/skill?id=skill-1');
    expect(screen.queryByRole('button', { name: '管理' })).toBeNull();
    expect(screen.getByRole('button', { name: '在会话中使用' })).toBeTruthy();
  });

  it('renders a skill as a product page with compact actions', async () => {
    renderDetail('/market/skill?id=skill-1');

    expect(screen.getByRole('heading', { name: '费用报销材料初审' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '技能' })).toBeNull();
    expect(screen.getByText('审核报销材料是否齐全。')).toBeTruthy();
    expect(screen.queryByText('2 份')).toBeNull();
    expect(screen.getByText('平台版本')).toBeTruthy();
    expect(screen.queryByText('可复用的专业能力')).toBeNull();
    expect(screen.queryByText('这个技能如何帮助你')).toBeNull();
    expect(screen.queryByText('报销审核')).toBeNull();
    expect(screen.queryByText('检查发票是否齐全。')).toBeNull();
    expect(screen.getByRole('button', { name: '复制 prompt' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '复制标识' })).toBeNull();
    expect(screen.queryByLabelText('技能快速开始')).toBeNull();
    fireEvent.click(screen.getByText('指令内容', { selector: 'summary' }));
    expect(screen.queryByText('资源管理器')).toBeNull();
    expect(await screen.findByRole('article', { name: 'SKILL.md 文件内容' })).toBeTruthy();
    expect(screen.getAllByText('SKILL.md').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('references'));
    expect(screen.getByText('expense-review-checklist.md')).toBeTruthy();
    const fileDirectory = screen.getByRole('complementary', { name: '文件目录' });
    expect(within(fileDirectory).queryByText('指令')).toBeNull();
    expect(within(fileDirectory).queryByText('参考')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回技能集市' }));
    expect(screen.getByTestId('location').textContent).toBe('/market/skills');
  });

  it('selects the exact skill revision in Session and disables revoked skills', () => {
    renderDetail('/market/skill?id=skill-1');
    fireEvent.click(screen.getByRole('button', { name: '在会话中使用' }));
    expect(screen.getByTestId('location').textContent).toBe('/session');
    expect(JSON.parse(screen.getByTestId('selection').textContent!)).toEqual({
      launchSkill: { skillId: 'skill-1', revisionId: 'revision-1', name: '费用报销材料初审' }
    });
    expect(sharedMock.recordDiscovery).not.toHaveBeenCalled();
    cleanup();
    sharedMock.useSelfSkill.mockReturnValue({
      data: { ...skill(), latestRevisionRevoked: true },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    renderDetail('/market/skill?id=skill-1');
    expect(
      (screen.getByRole('button', { name: '在会话中使用' }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('records only discovery when launching a Hub skill and never claims it was applied', () => {
    sharedMock.useSelfSkill.mockReturnValue({
      data: { ...skill(), key: 'linkee.community.0196e5f0-9abc-7abc-8def-0123456789ab' },
      isLoading: false
    });
    renderDetail('/market/skill?id=skill-1');
    fireEvent.click(screen.getByRole('button', { name: '在会话中使用' }));
    expect(sharedMock.recordDiscovery).toHaveBeenCalledExactlyOnceWith({
      skillId: 'skill-1',
      revisionId: 'revision-1'
    });
    expect(screen.getByTestId('location').textContent).toBe('/session');
  });

  it('reads usage and provenance from the matching revision reference asset', () => {
    const revision = skillRevision();
    sharedMock.useSelfSkill.mockReturnValue({
      data: { ...skill(), key: 'oss.skillhub.author.word' },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: {
        ...revision,
        manifest: {
          ...revision.manifest,
          assets: [
            ...revision.manifest!.assets!,
            {
              path: 'references/catalog.json',
              kind: 'reference',
              mediaType: 'application/json',
              contentDigest: 'sha256:catalog',
              sizeBytes: 300
            }
          ]
        }
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillAsset.mockImplementation((digest?: string) => ({
      data:
        digest === 'sha256:catalog'
          ? {
              key: 'skillhub.author.word',
              author: '原作者',
              version: '1.0.2',
              description: '## 能做什么\n\n整理文档格式。',
              sourceUrl: 'https://skillhub.cn/skills/author/word',
              sourceName: 'SkillHub',
              tags: ['文档排版'],
              setup: ['上传原稿。'],
              examples: [
                {
                  title: '统一格式',
                  prompt: '保留原有修订并统一标题样式。',
                  output: '可继续编辑的文档。'
                }
              ]
            }
          : '# 指令原文',
      isLoading: false,
      error: null,
      refetch: vi.fn()
    }));
    renderDetail('/market/skill?id=skill-1');
    expect(screen.getByRole('heading', { name: '怎么用在工作中' })).toBeTruthy();
    expect(screen.getByText('原作者')).toBeTruthy();
    expect(screen.getByText('上传原稿。')).toBeTruthy();
    expect(screen.getByRole('link', { name: '查看 SkillHub' }).getAttribute('href')).toBe(
      'https://skillhub.cn/skills/author/word'
    );
    expect(screen.queryByRole('heading', { name: '指令原文' })).toBeNull();
  });

  it('switches the skill file preview', () => {
    sharedMock.useSelfSkillAsset.mockImplementation((digest?: string) => ({
      data:
        digest === 'sha256:ref' ? '# 核对清单\n\n发票原件。' : '# 报销审核\n\n检查发票是否齐全。',
      isLoading: false,
      error: null,
      refetch: vi.fn()
    }));
    renderDetail('/market/skill?id=skill-1&file=references%2Fexpense-review-checklist.md');

    expect(document.querySelector('.skill-file-disclosure')?.hasAttribute('open')).toBe(true);
    expect(screen.getByRole('heading', { name: '核对清单' })).toBeTruthy();
    expect(screen.getByText('发票原件。')).toBeTruthy();
    expect(screen.queryByText('# 核对清单')).toBeNull();
  });

  it('shows JSON assets as plain read-only content', () => {
    const revision = skillRevision();
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: {
        ...revision,
        manifest: {
          ...revision.manifest,
          assets: [
            ...(revision.manifest?.assets ?? []),
            {
              path: 'schemas/input.json',
              kind: 'reference',
              mediaType: 'application/json',
              contentDigest: 'sha256:json',
              sizeBytes: 45
            }
          ]
        }
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillAsset.mockImplementation((digest?: string) => ({
      data:
        digest === 'sha256:json'
          ? { type: 'object', properties: { text: { type: 'string' } } }
          : '# 报销审核\n\n检查发票是否齐全。',
      isLoading: false,
      error: null,
      refetch: vi.fn()
    }));

    renderDetail('/market/skill?id=skill-1&file=schemas%2Finput.json');

    const fileContent = screen.getByRole('article', { name: 'input.json 文件内容' });
    expect(within(fileContent).getByText('schemas/input.json')).toBeTruthy();
    expect(fileContent.textContent).toContain('"type": "object"');
    expect(fileContent.textContent).toContain('"text"');
    expect(document.querySelector('.market-skill-source-line')).toBeNull();
  });

  it('renders imported SkillHub front matter as metadata instead of product copy', async () => {
    sharedMock.useSelfSkill.mockReturnValue({
      data: {
        ...skill(),
        name: 'speech-to-text',
        description: 'Turn audio and video into readable text. Supports common audio sources.'
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillAsset.mockReturnValue({
      data: [
        '---',
        'name: "speech-to-text"',
        'description: "Download audio and transcribe it.\\n\\n来源: SkillHub"',
        'tags:',
        '  - "design-media"',
        '  - "community"',
        '  - "imported"',
        '---',
        '# Speech to Text',
        '',
        'Turn audio and video into readable text.'
      ].join('\n'),
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    renderDetail('/market/skill?id=skill-1');

    expect(screen.getByRole('heading', { name: 'speech-to-text' })).toBeTruthy();
    expect(screen.getByText(/Turn audio and video into readable text\./)).toBeTruthy();
    expect(document.querySelector('.market-skill-overview')).toBeNull();
    expect(document.body.textContent).not.toContain('name: "speech-to-text"');
    expect(document.body.textContent).not.toContain('"design-media"');
    expect(document.body.textContent).not.toContain('\\n\\n来源');

    fireEvent.click(screen.getByText('指令内容', { selector: 'summary' }));

    const fileContent = await screen.findByRole('article', { name: 'SKILL.md 文件内容' });
    expect(within(fileContent).getByRole('heading', { name: 'Speech to Text' })).toBeTruthy();
    expect(within(fileContent).getByText('Turn audio and video into readable text.')).toBeTruthy();
    expect(within(fileContent).queryByText('name: "speech-to-text"')).toBeNull();
    expect(within(fileContent).queryByText('- "imported"')).toBeNull();
    expect(screen.queryByRole('article', { name: '文件编辑器' })).toBeNull();
  });
});
