import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import { CollaborationArtifactExplorer } from './collaborationArtifactExplorer';
import { downloadAgentAttachment } from '@keeco/shared/api';
import { invokeOffice } from '@keeco/plugins/builtin/office/client/api/office';
import { OfficePreviewDock, OfficePreviewProvider } from '@keeco/plugins/builtin/office/client';
import type { CollaborationArtifact } from './collaborationArtifactView';
import { resourceArtifact } from './collaborationResourceModel';
import { savedResource } from './collaborationResourceTestFixture';

vi.mock('@keeco/plugins/builtin/office/client/api/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/plugins/builtin/office/client/api/office')>()),
  invokeOffice: vi.fn(),
  fetchOfficeCapabilities: vi.fn().mockResolvedValue({})
}));

vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  downloadAgentAttachment: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('@keeco/plugins/builtin/work-management/client/api/endpoints', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@keeco/plugins/builtin/work-management/client/api/endpoints')
    >();
  return {
    ...actual,
    mattersApi: {
      documents: vi.fn().mockResolvedValue({ data: [], unavailable: [] })
    }
  };
});

const download = vi.fn();

vi.mock('@keeco/shared/hooks', () => ({
  useAgentAttachment: () => ({ data: undefined, isLoading: false, error: null })
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/collaboration', () => ({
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

it('selects a file and opens it directly without a details panel', async () => {
  vi.mocked(invokeOffice).mockRejectedValue(new Error('no preview'));
  renderExplorer({ items: [items[1]!] });
  const file = screen.getByRole('button', { name: '发布计划' });
  fireEvent.click(file);
  expect(screen.queryByRole('region', { name: '成果详情' })).toBeNull();
  fireEvent.doubleClick(file);
  expect(await screen.findByRole('region', { name: '文档预览：发布计划.docx' })).toBeTruthy();
});
it('downloads the selected attachment through its real attachment identity', async () => {
  renderExplorer();
  fireEvent.contextMenu(screen.getByRole('button', { name: 'weekly-report' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '下载' }));
  expect(downloadAgentAttachment).toHaveBeenCalledWith('att-report', 'weekly-report.md');
});
it('refuses downloading a newer export under a pinned catalog version', async () => {
  vi.mocked(downloadAgentAttachment).mockClear();
  vi.mocked(invokeOffice).mockResolvedValue({
    documentId: 'doc-1',
    version: 8,
    digest: savedResource.source.digest,
    attachmentId: 'wrong-export',
    result: {}
  });
  renderExplorer({
    items: [],
    artifactCollection: [resourceArtifact({ ...savedResource, folderPath: '' })]
  });
  fireEvent.contextMenu(screen.getByRole('button', { name: '发布演示' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '下载' }));
  await screen.findByText('该版本文件下载失败，请重试。');
  expect(downloadAgentAttachment).not.toHaveBeenCalled();
});
it('downloads a catalog version only when identity, version and digest match', async () => {
  vi.mocked(downloadAgentAttachment).mockClear();
  vi.mocked(invokeOffice).mockResolvedValue({
    documentId: 'doc-1',
    version: 3,
    digest: savedResource.source.digest,
    attachmentId: 'export-v3',
    name: 'deck.pptx',
    result: {}
  });
  renderExplorer({
    items: [],
    artifactCollection: [resourceArtifact({ ...savedResource, folderPath: '' })]
  });
  fireEvent.contextMenu(screen.getByRole('button', { name: '发布演示' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '下载' }));
  await vi.waitFor(() =>
    expect(downloadAgentAttachment).toHaveBeenCalledWith('export-v3', 'deck.pptx')
  );
});
it('does not treat uploaded materials or agents as work artifacts', () => {
  renderExplorer({
    items: [
      { id: 'upload', kind: 'upload', title: '原始数据.xlsx' },
      { id: 'agent', kind: 'agent', title: '助手' }
    ]
  });
  expect(screen.getByText('这里还没有文件')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '原始数据.xlsx' })).toBeNull();
});
it('keeps all loaded files reachable and switches between cards and rows', () => {
  renderExplorer({
    items: [],
    artifactCollection: Array.from({ length: 80 }, (_, index) =>
      resourceArtifact({
        ...savedResource,
        id: `file-${index}`,
        title: `文件 ${index}`,
        folderPath: ''
      })
    )
  });
  expect(screen.getAllByRole('listitem')).toHaveLength(80);
  fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
  expect(screen.getByRole('list', { name: '文件列表' }).getAttribute('data-layout')).toBe('list');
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
