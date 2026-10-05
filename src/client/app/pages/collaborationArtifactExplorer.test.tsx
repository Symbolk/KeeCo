import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import { CollaborationArtifactExplorer } from './collaborationArtifactExplorer';
import { downloadAgentAttachment } from '@tlaic/shared/api';
import { invokeOffice } from '../../shared/api/office';
import { OfficePreviewDock, OfficePreviewProvider } from '@tlaic/shared/agent';
import { createArtifactDesignFixtures } from './dev/ArtifactDesignFixture';
import type { CollaborationArtifact } from './collaborationArtifactView';
import { resourceArtifact } from './collaborationResourceModel';
import { savedResource } from './collaborationResourceTestFixture';

vi.mock('../../shared/api/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/api/office')>()),
  invokeOffice: vi.fn(),
  fetchOfficeCapabilities: vi.fn().mockResolvedValue({})
}));

vi.mock('@tlaic/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tlaic/shared/api')>()),
  downloadAgentAttachment: vi.fn().mockResolvedValue(undefined),
  mattersApi: {
    documents: vi.fn().mockResolvedValue({ data: [], unavailable: [] })
  }
}));

const download = vi.fn();

vi.mock('@tlaic/shared/hooks', () => ({
  useAgentAttachment: () => ({ data: undefined, isLoading: false, error: null })
}));

vi.mock('./collaborationArtifactModel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./collaborationArtifactModel')>();
  return {
    ...actual,
    downloadArtifactContent: (...args: unknown[]) => download(...args)
  };
});

const items: CollaborationReferenceItem[] = [
  {
    id: 'file-1',
    kind: 'generated',
    title: 'weekly-report.md',
    mediaType: 'text/markdown',
    content: '# 周报',
    detail: '周报助手的产出',
    attachment: {
      id: 'att-report',
      name: 'weekly-report.md',
      mediaType: 'text/markdown',
      sizeBytes: 64,
      contentDigest: '',
      extractedCharacters: 0,
      truncated: false,
      status: 'ready',
      createdAt: '2026-09-10T10:30:00.000Z'
    }
  },
  {
    id: 'document:office-draft',
    kind: 'generated',
    title: '发布计划.docx',
    officeDocumentId: 'office-draft',
    officeDocumentVersion: 3,
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    detail: '产品助手的产出'
  }
];

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  download.mockReset();
});

beforeEach(() => {
  download.mockReturnValue(true);
});

it('inspects and downloads the catalog version when newer document content may exist', async () => {
  vi.mocked(invokeOffice).mockClear();
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => ({
    documentId: 'doc-1',
    version: operation === 'inspect' && !input.targetVersion ? 4 : 3,
    digest: savedResource.source.digest,
    attachmentId: 'export-v3',
    name: 'deck.pptx',
    result: { inspect: { text: '已保存版本' } }
  }));
  renderExplorer({ items: [], artifactCollection: [resourceArtifact(savedResource)] });
  fireEvent.click(screen.getByRole('link', { name: '查看成果 发布演示' }));
  await screen.findByText('已保存版本');
  expect(invokeOffice).toHaveBeenCalledWith('inspect', { documentId: 'doc-1', targetVersion: 3 });
  fireEvent.click(screen.getByRole('button', { name: '发布演示 的更多操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '下载' }));
  await vi.waitFor(() =>
    expect(downloadAgentAttachment).toHaveBeenCalledWith('export-v3', 'deck.pptx')
  );
  expect(invokeOffice).toHaveBeenCalledWith('export', { documentId: 'doc-1' });
});

describe('CollaborationArtifactExplorer', () => {
  it('opens a newly created document from the living-artifact board', async () => {
    vi.mocked(invokeOffice).mockClear();
    vi.mocked(invokeOffice).mockRejectedValue(new Error('test read'));
    renderExplorer({
      items: [items[1]!]
    });
    const inProgress = screen.getByLabelText('全部成果');
    fireEvent.click(within(inProgress).getByRole('link', { name: '查看成果 发布计划' }));
    const detail = screen.getByRole('region', { name: '成果详情' });
    expect(within(detail).getByRole('heading', { name: '发布计划' })).toBeTruthy();
    fireEvent.click(within(detail).getByRole('button', { name: '版本' }));
    expect(within(detail).getByText('当前版本')).toBeTruthy();
    fireEvent.click(within(detail).getByRole('button', { name: '概览' }));
    fireEvent.click(within(detail).getByRole('button', { name: '打开' }));
    await screen.findByRole('region', { name: '文档预览：发布计划.docx' });
    expect(invokeOffice).toHaveBeenCalledWith('inspect', { documentId: 'office-draft' });
  });

  it('keeps generated reports in recently completed and opens previewable Markdown in Document', async () => {
    const onPreview = vi.fn();
    renderExplorer({ onPreview });
    const completed = screen.getByLabelText('全部成果');
    fireEvent.click(within(completed).getByRole('link', { name: '查看成果 weekly-report' }));
    expect(screen.getByRole('heading', { name: 'weekly-report' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '打开' }));
    expect(await screen.findByRole('region', { name: '文档预览：weekly-report.md' })).toBeTruthy();
    expect(onPreview).not.toHaveBeenCalled();
  });

  it('filters the board by artifact type instead of file format', () => {
    renderExplorer();
    fireEvent.click(screen.getByRole('option', { name: '文档' }));
    expect(
      within(screen.getByLabelText('全部成果')).getByRole('link', {
        name: '查看成果 weekly-report'
      })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: '代码' }));
    expect(screen.queryByLabelText('最近完成')).toBeNull();
    expect(screen.getByLabelText('全部成果')).toBeTruthy();
  });

  it('downloads a completed artifact from the more menu', () => {
    renderExplorer();
    fireEvent.click(screen.getByRole('button', { name: 'weekly-report 的更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '下载' }));
    expect(downloadAgentAttachment).toHaveBeenCalledWith('att-report', 'weekly-report.md');
  });

  it('does not treat uploaded materials or agents as work artifacts', () => {
    renderExplorer({
      items: [
        {
          id: 'upload-1',
          kind: 'upload',
          title: '原始数据.xlsx',
          mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        },
        { id: 'agent-1', kind: 'agent', title: '周报助手' }
      ]
    });
    expect(screen.getByText('还没有形成可持续维护的成果')).toBeTruthy();
    expect(screen.getByRole('option', { name: '全部' })).toBeTruthy();
    expect(screen.queryByLabelText('最近在用')).toBeNull();
    expect(screen.queryByLabelText('进行中')).toBeNull();
    expect(screen.queryByLabelText('最近完成')).toBeNull();
    expect(screen.getByLabelText('全部成果')).toBeTruthy();
    expect(screen.queryByText('周报助手')).toBeNull();
  });
});

it('renders every collection with the shared catalog card and view controls', () => {
  renderExplorer({ items: [items[1]!] });
  expect(screen.getByLabelText('成果列表')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看成果 发布计划' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '网格' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '列表' })).toBeTruthy();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('region', { name: '最近在用' })).toBeNull();
});

it('distinguishes an empty filter from an empty workspace and lets users clear it', () => {
  renderExplorer();
  fireEvent.click(screen.getByRole('option', { name: '代码' }));
  expect(screen.getByText('没有符合筛选条件的成果')).toBeTruthy();
  expect(screen.queryByText('还没有形成可持续维护的成果')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看全部成果' }));
  expect(screen.getByRole('link', { name: '查看成果 发布计划' })).toBeTruthy();
});

it('uses a compact file entry when the recorded document cannot be previewed', async () => {
  vi.mocked(invokeOffice).mockRejectedValue(new Error('no historical preview'));
  renderExplorer({ items: [items[1]!] });
  fireEvent.click(screen.getByRole('link', { name: '查看成果 发布计划' }));
  expect(await screen.findByText('此版本暂无预览')).toBeTruthy();
  expect(screen.getByRole('button', { name: '打开' })).toBeTruthy();
  expect(screen.queryByText('协作中持续维护的工作文档')).toBeNull();
});

function renderExplorer(
  overrides: {
    items?: CollaborationReferenceItem[];
    onPreview?: (item: CollaborationReferenceItem) => void;
    artifactCollection?: CollaborationArtifact[];
  } = {}
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AntdApp>
        <OfficePreviewProvider>
          <CollaborationArtifactExplorer
            items={overrides.items ?? items}
            artifactCollection={overrides.artifactCollection}
            previewUrls={{ 'att-report': 'blob:preview' }}
            collaborationId="collab-1"
            onPreview={overrides.onPreview ?? vi.fn()}
          />
          <OfficePreviewDock />
        </OfficePreviewProvider>
      </AntdApp>
    </QueryClientProvider>
  );
}

it('keeps list controls usable and supports opening a card with the keyboard', () => {
  renderExplorer();
  fireEvent.keyDown(screen.getByRole('link', { name: '查看成果 发布计划' }), { key: 'Enter' });
  expect(screen.getByRole('region', { name: '成果详情' })).toBeTruthy();
});

it('shows the current working document cover and version without mutating the chat receipt', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => ({
    documentId: 'office-draft',
    version: 4,
    digest: 'digest',
    result:
      operation === 'inspect'
        ? { inspect: { slides: [{ slideId: 'cover', elements: [] }] } }
        : { svg: '<svg xmlns="http://www.w3.org/2000/svg" />' }
  }));
  renderExplorer({ items: [items[1]!] });
  fireEvent.click(screen.getByRole('link', { name: '查看成果 发布计划' }));
  expect(await screen.findByRole('img', { name: '发布计划 首页预览' })).toBeTruthy();
  expect(screen.getAllByText('v4').length).toBeGreaterThan(0);
  expect(items[1]!.officeDocumentVersion).toBe(3);
  expect(invokeOffice).toHaveBeenCalledWith('inspect', {
    documentId: 'office-draft'
  });
});

it('falls back to inspected text when a concurrent edit advances the rendered version', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) => ({
    documentId: 'office-draft',
    version: operation === 'inspect' ? 3 : 4,
    digest: 'digest',
    result:
      operation === 'inspect'
        ? {
            inspect: {
              slides: [
                {
                  slideId: 'cover',
                  elements: [
                    {
                      elementId: 'title',
                      kind: 'text',
                      name: 'Title',
                      text: '历史版本标题',
                      capability: 'editable',
                      paragraphs: []
                    }
                  ]
                }
              ]
            }
          }
        : { svg: '<svg xmlns="http://www.w3.org/2000/svg" />' }
  }));
  renderExplorer({ items: [items[1]!] });
  fireEvent.click(screen.getByRole('link', { name: '查看成果 发布计划' }));
  expect(await screen.findByText('历史版本标题')).toBeTruthy();
  expect(screen.queryByRole('img', { name: '发布计划 首页预览' })).toBeNull();
});

it('keeps dense collections reachable through pagination and resets the page after filtering', () => {
  const collection = createArtifactDesignFixtures(80);
  renderExplorer({ items: [], artifactCollection: collection });
  expect(screen.getAllByRole('link', { name: /^查看成果 / })).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getByText('2 / 4')).toBeTruthy();
  expect(screen.getByRole('link', { name: `查看成果 ${collection[20]!.title}` })).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: '代码' }));
  expect(screen.getAllByRole('link', { name: /^查看成果 / })).toHaveLength(
    collection.filter((item) => item.type === 'code').length
  );
  expect(screen.queryByRole('navigation', { name: '成果列表分页' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: '全部' }));
  expect(screen.getByText('1 / 4')).toBeTruthy();
});
