import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import {
  artifactCatalogMark,
  artifactFileIconKind,
  artifactFileRenderKind,
  artifactKindLabel,
  buildArtifactCatalog,
  downloadArtifactContent,
  isOfficeDocumentArtifact,
  resolveArtifactApproval,
  resolveArtifactImageSrc,
  writeStoredArtifactApproval
} from './collaborationArtifactModel';

afterEach(() => {
  sessionStorage.clear();
});

const file: CollaborationReferenceItem = {
  id: 'file-1',
  kind: 'generated',
  title: 'weekly-report.md',
  mediaType: 'text/markdown',
  content: '# 周报'
};

const image: CollaborationReferenceItem = {
  id: 'image-1',
  kind: 'upload',
  title: 'image.png',
  mediaType: 'image/png',
  attachment: {
    id: 'att-image',
    name: 'image.png',
    mediaType: 'image/png',
    sizeBytes: 128,
    contentDigest: '',
    extractedCharacters: 0,
    truncated: false,
    status: 'ready',
    createdAt: ''
  }
};

const agent: CollaborationReferenceItem = {
  id: 'agent-1',
  kind: 'agent',
  title: '周报助手',
  summary: '整理周报'
};

describe('buildArtifactCatalog', () => {
  it('groups files and managed resources into typed sections', () => {
    expect(
      buildArtifactCatalog([
        file,
        image,
        agent,
        { id: 'skill-1', kind: 'skill', title: '会议纪要' },
        { id: 'workflow-1', kind: 'workflow', title: '报销审批' }
      ]).map((section) => [section.key, section.count])
    ).toEqual([
      ['file', 2],
      ['agent', 1],
      ['skill', 1],
      ['workflow', 1]
    ]);
  });
});

describe('artifact presentation helpers', () => {
  it('labels and renders files by media type', () => {
    expect(artifactKindLabel('upload')).toBe('上传文件');
    expect(artifactKindLabel('agent')).toBe('智能体');
    expect(artifactFileRenderKind('image.png', 'image/png')).toBe('image');
    expect(artifactFileRenderKind('weekly-report.md', 'text/markdown')).toBe('markdown');
    expect(artifactFileRenderKind('notes.txt', 'text/plain')).toBe('text');
    expect(artifactFileRenderKind('deck.pptx', 'application/vnd.ms-powerpoint')).toBe('binary');
    expect(artifactCatalogMark(file)).toBe('MD');
    expect(artifactCatalogMark(image)).toBe('PNG');
    expect(artifactCatalogMark(agent)).toBe('体');
  });

  it('prefers preview urls and data image sources', () => {
    expect(resolveArtifactImageSrc(image, { 'att-image': 'blob:preview' })).toBe('blob:preview');
    expect(
      resolveArtifactImageSrc({
        ...image,
        content: 'data:image/png;base64,abc'
      })
    ).toBe('data:image/png;base64,abc');
  });

  it('keeps managed artifacts pending until locally confirmed', () => {
    expect(resolveArtifactApproval(file)).toBe('approved');
    expect(resolveArtifactApproval(agent)).toBe('pending');
    writeStoredArtifactApproval(agent.id, 'approved');
    expect(resolveArtifactApproval(agent)).toBe('approved');
  });

  it('routes only attached office documents to the side editor', () => {
    expect(
      isOfficeDocumentArtifact({
        ...file,
        title: '周报.pptx',
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        attachment: { ...image.attachment!, name: '周报.pptx' }
      })
    ).toBe(true);
    expect(isOfficeDocumentArtifact(image)).toBe(false);
    expect(isOfficeDocumentArtifact(file)).toBe(false);
    expect(isOfficeDocumentArtifact({ ...file, title: '周报.docx', attachment: undefined })).toBe(
      false
    );
  });

  it('maps file extensions to tree icon kinds', () => {
    expect(
      artifactFileIconKind({
        ...file,
        title: '汇报.pptx',
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      })
    ).toBe('pptx');
    expect(artifactFileIconKind(image)).toBe('image');
    expect(artifactFileIconKind(file)).toBe('markdown');
    expect(artifactFileIconKind({ ...file, title: '台账.csv', mediaType: 'text/csv' })).toBe(
      'xlsx'
    );
    expect(artifactFileIconKind({ ...file, title: '打包.zip', mediaType: 'application/zip' })).toBe(
      'archive'
    );
    expect(artifactFileIconKind({ ...file, title: '说明.txt', mediaType: 'text/plain' })).toBe(
      'text'
    );
    expect(
      artifactFileIconKind({ ...file, title: '未知.xyz', mediaType: 'application/octet-stream' })
    ).toBe('file');
  });

  it('downloads available file content', () => {
    const click = vi.fn();
    const originalCreate = document.createElement.bind(document);
    const createElement = vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const element = originalCreate(tag);
      if (tag === 'a') element.click = click;
      return element;
    });

    expect(downloadArtifactContent({ name: 'empty.txt' })).toBe(false);
    expect(
      downloadArtifactContent({
        name: 'weekly-report.md',
        mediaType: 'text/markdown',
        content: '# 周报'
      })
    ).toBe(true);
    expect(click).toHaveBeenCalled();
    createElement.mockRestore();
  });
});
