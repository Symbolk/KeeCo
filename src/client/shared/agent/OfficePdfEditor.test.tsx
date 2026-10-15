import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  invokeOffice,
  listOfficeProposals,
  type OfficeDocument,
  type OfficeModificationAnnotation
} from '../api/office';
import { OfficeDocumentEditor } from './OfficeDocumentEditor';

const pdfEngine = vi.hoisted(() => ({ getDocument: vi.fn(), render: vi.fn(), destroy: vi.fn() }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/pdf.worker.test.mjs' }));
vi.mock('pdfjs-dist', () => ({
  getDocument: pdfEngine.getDocument,
  GlobalWorkerOptions: { workerSrc: '' }
}));
vi.mock('../api/office', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/office')>();
  return {
    ...actual,
    invokeOffice: vi.fn(),
    fetchOfficeCapabilities: vi.fn(async () => ({})),
    listOfficeProposals: vi.fn(),
    downloadOfficeAttachment: vi.fn()
  };
});
vi.mock('../api/agentAttachments', () => ({ downloadAgentAttachment: vi.fn() }));

let documentView: OfficeDocument;
beforeEach(() => {
  vi.clearAllMocks();
  documentView = {
    documentId: 'pdf',
    version: 2,
    digest: 'pdf-2',
    format: 'pdf',
    result: {
      inspect: {
        kind: 'pdf',
        pageCount: 2,
        editable: true,
        pages: [1, 2].map((page) => ({
          page,
          widthPt: 600,
          heightPt: 800,
          viewBox: [0, 0, 600, 800],
          rotation: 0,
          annotations:
            page === 1
              ? [
                  {
                    annotationId: '',
                    objectNumber: 9,
                    type: 'Text',
                    text: '原件批注',
                    rect: [20, 20, 38, 38],
                    editable: false
                  }
                ]
              : []
        }))
      }
    }
  };
  vi.mocked(listOfficeProposals).mockResolvedValue([]);
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'render'
      ? { ...documentView, result: { pdfBytes: new TextEncoder().encode('%PDF-original-bytes') } }
      : documentView
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ target, contentRect: { width: 600, height: 800 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver
        );
      }
      disconnect() {}
      unobserve() {}
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  pdfEngine.render.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });
  pdfEngine.destroy.mockResolvedValue(undefined);
  pdfEngine.getDocument.mockReturnValue({
    destroy: pdfEngine.destroy,
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        getViewport: ({ scale }: { scale: number }) => ({
          scale,
          width: 600 * scale,
          height: 800 * scale,
          convertToViewportPoint: (x: number, y: number) => [x * scale, (800 - y) * scale],
          convertToPdfPoint: (x: number, y: number) => [x / scale, 800 - y / scale]
        }),
        render: pdfEngine.render
      })
    })
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openPDF() {
  render(<OfficeDocumentEditor documentId="pdf" name="原件.pdf" onClose={() => {}} />);
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
}

it('renders original PDF bytes instead of extracted text and does not auto-select unnamed imported notes', async () => {
  await openPDF();
  expect(invokeOffice).toHaveBeenCalledWith('render', { documentId: 'pdf' });
  expect(new TextDecoder().decode(pdfEngine.getDocument.mock.calls[0][0].data)).toBe(
    '%PDF-original-bytes'
  );
  expect(screen.queryByRole('navigation', { name: '幻灯片缩略图' })).toBeNull();
  expect(screen.queryByRole('button', { name: '删除此批注' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '批注：原件批注' }));
  expect(screen.queryByRole('button', { name: '删除此批注' })).toBeNull();
});

it('keeps note drafts across page navigation and saves the captured PDF coordinates on the same version', async () => {
  await openPDF();
  fireEvent.click(screen.getByRole('button', { name: '添加批注' }));
  fireEvent.click(screen.getByRole('img', { name: 'PDF 第 1 页' }), { clientX: 120, clientY: 200 });
  fireEvent.change(screen.getByRole('textbox', { name: 'PDF 批注内容' }), {
    target: { value: '请核对数字' }
  });
  expect(screen.getByRole('button', { name: '保存' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'PDF 下一页' }));
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 2 页' }).getAttribute('aria-busy')).toBe('false')
  );
  fireEvent.click(screen.getByRole('button', { name: 'PDF 上一页' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑草稿批注：请核对数字' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'PDF 批注内容' }), {
    target: { value: '请核对合计' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'transact',
      expect.objectContaining({
        documentId: 'pdf',
        commands: [
          expect.objectContaining({
            type: 'addPdfNote',
            page: 1,
            xPt: 120,
            yPt: 600,
            text: '请核对合计'
          })
        ]
      }),
      expect.any(String)
    )
  );
});

it('cites a read-only PDF page without offering to modify its source', async () => {
  documentView.result!.inspect!.editable = false;
  documentView.result!.inspect!.readOnlyCode = 'signed';
  const onReference = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="pdf"
      name="原件.pdf"
      onClose={() => {}}
      onRequestAgentEdit={onReference}
    />
  );
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  expect(screen.getByRole('button', { name: '引用 PDF 页面' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '旋转页面' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '引用本页' }));
  expect(onReference).toHaveBeenCalledWith(
    expect.objectContaining({ documentId: 'pdf', version: 2, digest: 'pdf-2', page: 1 })
  );
  expect(onReference.mock.calls[0][0].region).toBeUndefined();
});

it('does not cite a saved PDF version while a local page edit is unsaved', async () => {
  const onReference = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="pdf"
      name="原件.pdf"
      onClose={() => {}}
      onRequestAgentEdit={onReference}
    />
  );
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  const cite = screen.getByRole('button', { name: '引用本页' });
  expect(cite.hasAttribute('disabled')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '添加批注' }));
  fireEvent.click(screen.getByRole('img', { name: 'PDF 第 1 页' }), { clientX: 120, clientY: 200 });
  fireEvent.change(screen.getByRole('textbox', { name: 'PDF 批注内容' }), {
    target: { value: '待保存的说明' }
  });
  expect(screen.queryByRole('button', { name: '引用本页' })).toBeNull();
  expect(onReference).not.toHaveBeenCalled();
});

it('pins an annotation citation to the live draft sequence while a note draft is staged', async () => {
  // A saved-version citation must never silently ride a moved draft: while
  // staged commands exist the reference carries the draft pin, and the
  // saved-version entries stay disabled until the draft is resolved.
  const annotation: OfficeModificationAnnotation = {
    id: 'note-1',
    selection: {
      documentId: 'pdf',
      version: 2,
      digest: 'pdf-2',
      format: 'pdf',
      name: '原件.pdf',
      label: 'PDF · 第 1 页',
      page: 1
    },
    text: '重点核对这一页',
    status: 'open',
    createdAt: 't',
    updatedAt: 't'
  };
  const onReference = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="pdf"
      name="原件.pdf"
      onClose={() => {}}
      annotations={[annotation]}
      onRequestAgentEdit={onReference}
    />
  );
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  fireEvent.click(screen.getByRole('button', { name: '添加批注' }));
  fireEvent.click(screen.getByRole('img', { name: 'PDF 第 1 页' }), { clientX: 120, clientY: 200 });
  fireEvent.change(screen.getByRole('textbox', { name: 'PDF 批注内容' }), {
    target: { value: '待保存的页内草稿' }
  });
  // Dirty: the saved-version citation entry (交给 AI 修改 for an editable
  // page) is disabled…
  expect(screen.getByRole('button', { name: '交给 AI 修改' }).hasAttribute('disabled')).toBe(true);
  // …while the annotation citation still fires and carries the draft pin.
  fireEvent.click(screen.getByRole('button', { name: '批注 PDF · 第 1 页 1 条' }));
  const panel = await screen.findByRole('region', { name: '文档批注' });
  fireEvent.click(within(panel).getByRole('button', { name: '交给 AI 修改' }));
  expect(onReference).toHaveBeenCalledWith(
    expect.objectContaining({ documentId: 'pdf', version: 2, digest: 'pdf-2', page: 1 }),
    expect.any(Array),
    undefined,
    1
  );
});

it('frames a PDF source region in page points and keeps it separate from page edits', async () => {
  const onReference = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ target, contentRect: { width: 300, height: 400 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver
        );
      }
      disconnect() {}
      unobserve() {}
    }
  );
  render(
    <OfficeDocumentEditor
      documentId="pdf"
      name="原件.pdf"
      onClose={() => {}}
      onRequestAgentEdit={onReference}
    />
  );
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  const page = screen.getByRole('img', { name: 'PDF 第 1 页' }).parentElement!;
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 300,
    height: 400,
    right: 300,
    bottom: 400
  } as DOMRect);
  fireEvent.click(screen.getByRole('button', { name: '框选引用区域' }));
  fireEvent.pointerDown(page, { pointerId: 1, clientX: 30, clientY: 40 });
  fireEvent.pointerMove(page, { pointerId: 1, clientX: 90, clientY: 75 });
  fireEvent.pointerUp(page, { pointerId: 1, clientX: 90, clientY: 75 });
  expect(page.querySelector('.office-pdf-selected-region')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '引用选中区域' }));
  expect(onReference).toHaveBeenCalledWith(
    expect.objectContaining({
      documentId: 'pdf',
      version: 2,
      page: 1,
      region: {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 60,
        yMinPt: 80,
        xMaxPt: 180,
        yMaxPt: 150
      }
    })
  );
  onReference.mockClear();
  fireEvent.click(screen.getByRole('button', { name: '引用 PDF 区域' }));
  expect(onReference).toHaveBeenCalledWith(
    expect.objectContaining({
      documentId: 'pdf',
      version: 2,
      page: 1,
      region: {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 60,
        yMinPt: 80,
        xMaxPt: 180,
        yMaxPt: 150
      }
    }),
    expect.any(Array)
  );
  fireEvent.click(screen.getByRole('button', { name: 'PDF 下一页' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '交给 AI 修改' })).toBeTruthy());
  expect(screen.queryByRole('button', { name: '选择整页' })).toBeNull();
});

it('returns to a cited PDF region on another page and restores its exact highlight', async () => {
  const onSelection = vi.fn();
  const props = { documentId: 'pdf', name: '原件.pdf', onClose: () => {}, onSelection };
  const { rerender } = render(<OfficeDocumentEditor {...props} />);
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  const region = {
    coordinateSpace: 'displayedCropPageTopLeftPt' as const,
    xMinPt: 60,
    yMinPt: 80,
    xMaxPt: 180,
    yMaxPt: 150
  };
  rerender(
    <OfficeDocumentEditor
      {...props}
      focusRequest={{
        id: 'citation-page-2',
        selection: {
          documentId: 'pdf',
          version: 2,
          digest: 'pdf-2',
          format: 'pdf',
          name: '原件.pdf',
          label: 'PDF 第 2 页区域',
          page: 2,
          region
        }
      }}
    />
  );
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 2 页' }).getAttribute('aria-busy')).toBe('false')
  );
  const highlight = document.querySelector<HTMLElement>('.office-pdf-selected-region');
  expect(highlight).toBeTruthy();
  expect(highlight?.style.left).toBe('60px');
  expect(highlight?.style.top).toBe('80px');
  expect(highlight?.style.width).toBe('120px');
  expect(highlight?.style.height).toBe('70px');
  expect(onSelection).toHaveBeenCalledWith(expect.objectContaining({ page: 2, region }));
});

it('does not project a historical PDF region onto a newer document version', async () => {
  const props = { documentId: 'pdf', name: '原件.pdf', onClose: () => {} };
  const { rerender } = render(<OfficeDocumentEditor {...props} />);
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  const region = {
    coordinateSpace: 'displayedCropPageTopLeftPt' as const,
    xMinPt: 60,
    yMinPt: 80,
    xMaxPt: 180,
    yMaxPt: 150
  };
  const selection = {
    documentId: 'pdf',
    version: 2,
    digest: 'pdf-2',
    format: 'pdf' as const,
    name: '原件.pdf',
    label: 'PDF 第 2 页区域',
    page: 2,
    region
  };
  rerender(
    <OfficeDocumentEditor {...props} focusRequest={{ id: 'current-citation', selection }} />
  );
  await waitFor(() => expect(document.querySelector('.office-pdf-selected-region')).toBeTruthy());
  rerender(
    <OfficeDocumentEditor
      {...props}
      focusRequest={{
        id: 'historical-citation',
        selection: { ...selection, version: 1, digest: 'pdf-1', page: 1 }
      }}
    />
  );
  await waitFor(() => expect(document.querySelector('.office-pdf-selected-region')).toBeNull());
  expect(screen.getByText(/引用来自 v1，当前文档为 v2/)).toBeTruthy();
  expect(screen.getByRole('img', { name: 'PDF 第 2 页' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看版本对比' }));
  expect(await screen.findByRole('region', { name: '文档版本对比' })).toBeTruthy();
});

it('rejects a citation whose digest differs even when its version number matches', async () => {
  const { rerender } = render(
    <OfficeDocumentEditor documentId="pdf" name="原件.pdf" onClose={() => {}} />
  );
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF 第 1 页' }).getAttribute('aria-busy')).toBe('false')
  );
  rerender(
    <OfficeDocumentEditor
      documentId="pdf"
      name="原件.pdf"
      onClose={() => {}}
      focusRequest={{
        id: 'wrong-digest',
        selection: {
          documentId: 'pdf',
          version: 2,
          digest: 'another-content',
          format: 'pdf',
          name: '原件.pdf',
          label: 'PDF 第 2 页区域',
          page: 2,
          region: {
            coordinateSpace: 'displayedCropPageTopLeftPt',
            xMinPt: 60,
            yMinPt: 80,
            xMaxPt: 180,
            yMaxPt: 150
          }
        }
      }}
    />
  );
  expect(await screen.findByText(/内容摘要不一致，未定位原位置/)).toBeTruthy();
  expect(screen.getByRole('img', { name: 'PDF 第 1 页' })).toBeTruthy();
  expect(document.querySelector('.office-pdf-selected-region')).toBeNull();
});

it('rejects a stale preview response before loading it in the renderer', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'render'
      ? { ...documentView, version: 3, result: { pdfBase64: btoa('%PDF-other-version') } }
      : documentView
  );
  render(<OfficeDocumentEditor documentId="pdf" name="原件.pdf" onClose={() => {}} />);
  expect((await screen.findByRole('alert')).textContent).toContain('新版本');
  expect(pdfEngine.getDocument).not.toHaveBeenCalled();
});

it('retains compatibility with inline PDF data during a rolling deployment', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (operation) =>
    operation === 'render'
      ? { ...documentView, result: { pdfBase64: btoa('%PDF-legacy-bytes') } }
      : documentView
  );
  await openPDF();
  expect(new TextDecoder().decode(pdfEngine.getDocument.mock.calls[0][0].data)).toBe(
    '%PDF-legacy-bytes'
  );
});

it('omits unsupported PDF mutations for signed originals while retaining page preview', async () => {
  documentView.result!.inspect!.editable = false;
  documentView.result!.inspect!.readOnlyReason = '已签名 PDF 仅预览';
  await openPDF();
  for (const name of ['添加批注', '旋转页面', '删除页面'])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByText('已签名 PDF 仅预览')).toBeTruthy();
});
