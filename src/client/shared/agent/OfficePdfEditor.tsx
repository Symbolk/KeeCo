import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Button as TextButton } from '@keeco/components/basic';
import {
  ChevronLeft,
  ChevronRight,
  MessageSquarePlus,
  Quote,
  RotateCw,
  ScanSearch,
  Trash2
} from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState } from 'react';
import { createClientCorrelationToken } from '../api/idempotency';
import { invokeOffice, type OfficeSelection, type PdfRegion } from '../api/office';
import { OfficeAnnotationChrome, type OfficeCollaborationProps } from './OfficeAnnotationChrome';
import type { OfficeSession } from './useOfficeSession';

type Props = {
  session: OfficeSession;
  onSelection: (selection: Partial<OfficeSelection>) => void;
} & OfficeCollaborationProps;
type Viewport = ReturnType<PDFPageProxy['getViewport']>;
type NoteDraft = { xPt: number; yPt: number; text: string; clientRef: string; page: number };
type RegionDrag = { pointerId: number; startX: number; startY: number; endX: number; endY: number };

const clamp = (value: number, limit: number) => Math.max(0, Math.min(value, limit));
const roundPoint = (value: number) => Math.round(value * 100) / 100;

export default function OfficePdfEditor({
  session,
  onSelection,
  annotations: collaborationAnnotations,
  submittedAnnotationIds,
  proposalReviewScopes,
  proposalKeys = [],
  selectionForTarget,
  onAddAnnotation,
  onUpdateAnnotation,
  onRebindAnnotation,
  onDeleteAnnotation,
  onReferenceSelection,
  focus
}: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [viewport, setViewport] = useState<Viewport>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [selectingRegion, setSelectingRegion] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<PdfRegion>();
  const [regionDrag, setRegionDrag] = useState<RegionDrag>();
  const [note, setNote] = useState<NoteDraft>();
  const [selectedNote, setSelectedNote] = useState<number>();
  const [rendering, setRendering] = useState(true);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const document = session.document;
  const inspect = document?.result?.inspect;
  const readOnlyReason =
    (inspect?.readOnlyCode === 'unsupported'
      ? '当前 PDF 支持阅读和预览，暂不支持修改页面或文件内批注。'
      : inspect?.readOnlyReason) ||
    (inspect?.readOnlyCode === 'encrypted'
      ? '加密 PDF 仅预览，编辑前请提供有权修改的未加密副本。'
      : inspect?.readOnlyCode === 'signed'
        ? '已签名 PDF 仅预览，避免编辑破坏签名。'
        : undefined);
  const count = inspect?.pageCount ?? 1;
  const currentPage = Math.min(page, count);
  const pageData = inspect?.pages?.find((item) => item.page === currentPage);
  const locked = Boolean(
    session.busy ||
    session.conflict ||
    session.uncertain ||
    session.awaitingRefresh ||
    inspect?.editable === false
  );
  const referenceBlocked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const referenceTarget = selectionForTarget?.({
    page: currentPage,
    ...(selectedRegion ? { region: selectedRegion } : {}),
    label: selectedRegion ? `PDF · 第 ${currentPage} 页区域` : `PDF · 第 ${currentPage} 页`
  });
  const commands = Object.values(session.staged).flat();
  const annotations = (pageData?.annotations ?? []).filter(
    (item) =>
      !commands.some(
        (command) => command.type === 'removePdfNote' && command.annotationId === item.annotationId
      )
  );
  const pendingNotes = commands.filter(
    (command) => command.type === 'addPdfNote' && command.page === currentPage
  );
  const selected = annotations.find((item) => item.objectNumber === selectedNote);

  useEffect(() => {
    if (!document) return;
    let active = true;
    let destroy: (() => Promise<void>) | undefined;
    setPdf(undefined);
    setViewport(undefined);
    setError('');
    setRendering(true);
    void (async () => {
      const rendered = await invokeOffice('render', { documentId: document.documentId });
      if (rendered.version !== document.version || rendered.digest !== document.digest)
        throw new Error('文档已有新版本，请刷新后继续。');
      if (!rendered.result?.pdfBytes && !rendered.result?.pdfBase64)
        throw new Error('服务尚未返回原始 PDF 预览，请更新服务后重试。');
      const bytes =
        rendered.result.pdfBytes ??
        Uint8Array.from(atob(rendered.result.pdfBase64!), (character) => character.charCodeAt(0));
      const engine = await import('pdfjs-dist');
      if (!active) return;
      engine.GlobalWorkerOptions.workerSrc = workerUrl;
      const loading = engine.getDocument({
        data: bytes,
        enableXfa: false,
        useSystemFonts: true,
        stopAtErrors: true,
        maxImageSize: 32_000_000
      });
      destroy = () => loading.destroy();
      const loaded = await loading.promise;
      if (loaded.numPages !== document.result?.inspect?.pageCount) {
        await loading.destroy();
        throw new Error('PDF 页数与当前文档版本不一致，请刷新后重试。');
      }
      if (active) setPdf(loaded);
    })().catch((reason) => {
      if (active) {
        setError(reason instanceof Error ? reason.message : 'PDF 无法载入。');
        setRendering(false);
      }
    });
    return () => {
      active = false;
      void destroy?.().catch(() => {});
    };
  }, [document?.documentId, document?.version, document?.digest, retry]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBounds({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || !canvas.current || !bounds.width || !bounds.height) return;
    let active = true;
    let cancel: (() => void) | undefined;
    setRendering(true);
    setError('');
    void (async () => {
      const pdfPage = await pdf.getPage(currentPage);
      if (!active || !canvas.current) return;
      const original = pdfPage.getViewport({ scale: 1 });
      const scale = Math.min(bounds.width / original.width, bounds.height / original.height);
      const next = pdfPage.getViewport({ scale: Math.max(0.05, scale) });
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(16_000_000 / (next.width * next.height)),
        8192 / next.width,
        8192 / next.height
      );
      const target = canvas.current;
      const context = target.getContext('2d');
      if (!context) throw new Error('浏览器无法创建 PDF 画布。');
      target.width = Math.ceil(next.width * ratio);
      target.height = Math.ceil(next.height * ratio);
      const task = pdfPage.render({
        canvas: target,
        canvasContext: context,
        viewport: next,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0]
      });
      cancel = () => task.cancel();
      await task.promise;
      if (active) {
        setViewport(next);
        setRendering(false);
      }
    })().catch((reason) => {
      if (active) {
        setError(reason instanceof Error ? reason.message : '页面渲染失败。');
        setRendering(false);
      }
    });
    return () => {
      active = false;
      cancel?.();
    };
  }, [pdf, currentPage, bounds]);

  useEffect(() => {
    if (focus?.page && focus.page !== currentPage) setPage(focus.page);
  }, [focus?.page]);
  useEffect(() => {
    setSelectedNote(undefined);
    setNote(undefined);
    setPlacing(false);
    setSelectingRegion(false);
    setSelectedRegion(undefined);
    setRegionDrag(undefined);
    onSelection({ page: currentPage, label: `PDF · 第 ${currentPage} 页` });
  }, [currentPage, document?.version]);
  useEffect(() => {
    if (focus?.page === currentPage && focus.region) {
      setSelectedRegion(focus.region);
      onSelection({
        page: currentPage,
        region: focus.region,
        label: `PDF · 第 ${currentPage} 页区域`
      });
    } else {
      setSelectedRegion(undefined);
    }
  }, [focus?.page, focus?.region, currentPage]);

  const localPoint = (element: HTMLElement, clientX: number, clientY: number) => {
    if (!viewport) return [0, 0] as const;
    const rect = element.getBoundingClientRect();
    const width = rect.width || viewport.width;
    const height = rect.height || viewport.height;
    return [
      clamp(((clientX - rect.left) / width) * viewport.width, viewport.width),
      clamp(((clientY - rect.top) / height) * viewport.height, viewport.height)
    ] as const;
  };
  const regionRect = regionDrag
    ? {
        left: Math.min(regionDrag.startX, regionDrag.endX),
        top: Math.min(regionDrag.startY, regionDrag.endY),
        width: Math.abs(regionDrag.endX - regionDrag.startX),
        height: Math.abs(regionDrag.endY - regionDrag.startY)
      }
    : selectedRegion && viewport
      ? {
          left: selectedRegion.xMinPt * viewport.scale,
          top: selectedRegion.yMinPt * viewport.scale,
          width: (selectedRegion.xMaxPt - selectedRegion.xMinPt) * viewport.scale,
          height: (selectedRegion.yMaxPt - selectedRegion.yMinPt) * viewport.scale
        }
      : undefined;

  const markerStyle = (rect: number[]) => {
    if (!viewport) return undefined;
    const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
    const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
    return { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px` };
  };
  return (
    <div className="office-pdf-editor">
      <div
        className="office-edit-toolbar"
        aria-label={inspect?.editable === false ? 'PDF 阅读工具' : 'PDF 编辑工具'}
      >
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          aria-label="PDF 上一页"
          disabled={currentPage <= 1}
          onClick={() => setPage(currentPage - 1)}
          type="text"
        >
          <ChevronLeft size={14} />
        </TextButton>
        <span>
          {currentPage} / {count}
        </span>
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          aria-label="PDF 下一页"
          disabled={currentPage >= count}
          onClick={() => setPage(currentPage + 1)}
          type="text"
        >
          <ChevronRight size={14} />
        </TextButton>
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          disabled={referenceBlocked || session.dirty || !referenceTarget || !onReferenceSelection}
          title={session.dirty ? '先保存或撤销当前修改再引用' : undefined}
          onClick={() => {
            if (referenceTarget) onReferenceSelection?.(referenceTarget);
          }}
          type="text"
        >
          <Quote size={14} />
          {selectedRegion ? '引用选中区域' : '引用本页'}
        </TextButton>
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          disabled={referenceBlocked || !viewport || rendering}
          aria-pressed={selectingRegion}
          onClick={() => {
            setSelectingRegion(!selectingRegion);
            setRegionDrag(undefined);
            setSelectedRegion(undefined);
            setPlacing(false);
            setSelectedNote(undefined);
            onSelection({ page: currentPage, label: `PDF · 第 ${currentPage} 页` });
          }}
          type="text"
        >
          <ScanSearch size={14} />
          框选引用区域
        </TextButton>
        {selectedRegion ? (
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            onClick={() => {
              setSelectedRegion(undefined);
              onSelection({ page: currentPage, label: `PDF · 第 ${currentPage} 页` });
            }}
            type="text"
          >
            选择整页
          </TextButton>
        ) : null}
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          disabled={locked || !viewport || rendering}
          aria-pressed={placing}
          onClick={() => {
            setPlacing(!placing);
            setSelectedNote(undefined);
            setSelectingRegion(false);
            setRegionDrag(undefined);
          }}
          type="text"
        >
          <MessageSquarePlus size={14} />
          添加批注
        </TextButton>
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          disabled={locked || session.dirty}
          onClick={() =>
            void session.run('transact', {
              commands: [{ type: 'rotatePdfPage', page: currentPage, degrees: 90 }]
            })
          }
          type="text"
        >
          <RotateCw size={14} />
          旋转页面
        </TextButton>
        <ConfirmActionButton
          htmlType="button"
          disabled={locked || session.dirty || count <= 1}
          onConfirm={() => {
            void session.run('transact', {
              commands: [{ type: 'deletePdfPage', page: currentPage }]
            });
          }}
          type="text"
        >
          <Trash2 size={14} />
          删除页面
        </ConfirmActionButton>
        <OfficeAnnotationChrome
          target={selectionForTarget?.({
            page: currentPage,
            label: `PDF · 第 ${currentPage} 页`
          })}
          annotations={collaborationAnnotations}
          submittedAnnotationIds={submittedAnnotationIds}
          proposalReviewScopes={proposalReviewScopes}
          locked={locked}
          onAdd={onAddAnnotation}
          onUpdate={onUpdateAnnotation}
          onRebind={onRebindAnnotation}
          onDelete={onDeleteAnnotation}
          onReference={onReferenceSelection}
        />
        {placing ? <span className="office-edit-hint">点击页面定位批注</span> : null}
        {selectingRegion ? (
          <span className="office-edit-hint">在页面上拖拽框选来源区域</span>
        ) : null}
        {selectedRegion ? (
          <span className="office-edit-hint">已选中来源区域，可在上方引用</span>
        ) : null}
      </div>
      {readOnlyReason ? <p className="office-editor-note">{readOnlyReason}</p> : null}
      {error ? (
        <div role="alert" className="office-pdf-error">
          {error}
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            onClick={() => setRetry((value) => value + 1)}
            type="text"
          >
            重试 PDF 预览
          </TextButton>
        </div>
      ) : null}
      <div className="office-pdf-page-frame" ref={frame}>
        {!pdf && !error ? <p role="status">正在载入 PDF 页面…</p> : null}
        <div
          className={`office-pdf-page${placing ? ' is-placing' : ''}${
            selectingRegion ? ' is-selecting-region' : ''
          }${proposalKeys.includes(`pdf-page:${currentPage}`) ? ' has-ai-proposal' : ''}`}
          style={{
            width: viewport?.width || 1,
            height: viewport?.height || 1,
            visibility: viewport ? 'visible' : 'hidden'
          }}
          onClick={(event) => {
            if (!placing || !viewport || locked || rendering) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const [xPt, yPt] = viewport.convertToPdfPoint(
              event.clientX - rect.left,
              event.clientY - rect.top
            );
            setNote({
              xPt,
              yPt,
              text: '',
              clientRef: createClientCorrelationToken(),
              page: currentPage
            });
            setPlacing(false);
          }}
          onPointerDown={(event) => {
            if (
              !selectingRegion ||
              !viewport ||
              rendering ||
              referenceBlocked ||
              (event.target as HTMLElement).closest('button')
            )
              return;
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            const [x, y] = localPoint(event.currentTarget, event.clientX, event.clientY);
            setRegionDrag({ pointerId: event.pointerId, startX: x, startY: y, endX: x, endY: y });
          }}
          onPointerMove={(event) => {
            if (!regionDrag || regionDrag.pointerId !== event.pointerId) return;
            const [x, y] = localPoint(event.currentTarget, event.clientX, event.clientY);
            setRegionDrag({ ...regionDrag, endX: x, endY: y });
          }}
          onPointerUp={(event) => {
            if (!regionDrag || regionDrag.pointerId !== event.pointerId || !viewport) return;
            event.currentTarget.releasePointerCapture?.(event.pointerId);
            const [x, y] = localPoint(event.currentTarget, event.clientX, event.clientY);
            const xMin = Math.min(regionDrag.startX, x);
            const yMin = Math.min(regionDrag.startY, y);
            const xMax = Math.max(regionDrag.startX, x);
            const yMax = Math.max(regionDrag.startY, y);
            setRegionDrag(undefined);
            if (xMax - xMin < 5 || yMax - yMin < 5) return;
            const region: PdfRegion = {
              coordinateSpace: 'displayedCropPageTopLeftPt',
              xMinPt: roundPoint(xMin / viewport.scale),
              yMinPt: roundPoint(yMin / viewport.scale),
              xMaxPt: roundPoint(xMax / viewport.scale),
              yMaxPt: roundPoint(yMax / viewport.scale)
            };
            if (region.xMaxPt <= region.xMinPt || region.yMaxPt <= region.yMinPt) return;
            setSelectedRegion(region);
            setSelectingRegion(false);
            onSelection({ page: currentPage, region, label: `PDF · 第 ${currentPage} 页区域` });
          }}
          onPointerCancel={() => setRegionDrag(undefined)}
        >
          <canvas
            ref={canvas}
            role="img"
            aria-label={`PDF 第 ${currentPage} 页`}
            aria-busy={rendering}
          />
          {regionRect ? (
            <div className="office-pdf-selected-region" style={regionRect} aria-hidden />
          ) : null}
          {annotations
            .filter((item) => item.type === 'Text')
            .map((item) => (
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                className="office-pdf-note-marker"
                key={item.objectNumber}
                style={markerStyle(item.rect)}
                title={item.text}
                aria-label={`批注：${item.text.slice(0, 40)}`}
                aria-pressed={item.objectNumber === selectedNote}
                onClick={(event) => {
                  event.stopPropagation();
                  setSelectedNote(item.objectNumber);
                  setNote(undefined);
                  setSelectedRegion(undefined);
                  setSelectingRegion(false);
                  onSelection({
                    page: currentPage,
                    annotationId: item.annotationId || undefined,
                    label: `第 ${currentPage} 页批注 · ${item.text.slice(0, 32)}`
                  });
                }}
                type="text"
              >
                <MessageSquarePlus size={14} />
              </TextButton>
            ))}
          {pendingNotes.map((item) => (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="office-pdf-note-marker is-draft"
              key={String(item.clientRef)}
              title={String(item.text)}
              aria-label={`编辑草稿批注：${String(item.text).slice(0, 40)}`}
              disabled={locked}
              style={markerStyle([
                Number(item.xPt),
                Number(item.yPt),
                Number(item.xPt) + 18,
                Number(item.yPt) + 18
              ])}
              onClick={(event) => {
                event.stopPropagation();
                setPlacing(false);
                setSelectedNote(undefined);
                setNote({
                  xPt: Number(item.xPt),
                  yPt: Number(item.yPt),
                  text: String(item.text),
                  clientRef: String(item.clientRef),
                  page: currentPage
                });
              }}
              type="text"
            >
              <MessageSquarePlus size={14} />
            </TextButton>
          ))}
        </div>
      </div>
      {note ? (
        <form
          className="office-pdf-note-editor"
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked && note.text.trim()) {
              session.stage(`pdf-note:${note.clientRef}`, [{ type: 'addPdfNote', ...note }]);
              setNote(undefined);
            }
          }}
        >
          <textarea
            autoFocus
            aria-label="PDF 批注内容"
            placeholder="写下批注，不会覆盖原文…"
            value={note.text}
            maxLength={8000}
            disabled={locked}
            onChange={(event) => {
              const draft = { ...note, text: event.target.value };
              setNote(draft);
              session.stage(
                `pdf-note:${draft.clientRef}`,
                draft.text.trim() ? [{ type: 'addPdfNote', ...draft }] : []
              );
            }}
          />
          <div>
            <TextButton
              autoInsertSpace={false}
              htmlType="submit"
              disabled={locked || !note.text.trim()}
              type="text"
            >
              添加到草稿
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              onClick={() => {
                session.stage(`pdf-note:${note.clientRef}`, []);
                setNote(undefined);
              }}
              type="text"
            >
              取消
            </TextButton>
          </div>
        </form>
      ) : selected ? (
        <aside className="office-pdf-note-editor">
          <p>{selected.text}</p>
          <ConfirmActionButton
            htmlType="button"
            disabled={locked || !selected.editable}
            onConfirm={() => {
              session.stage(`pdf-remove:${selected.annotationId}`, [
                { type: 'removePdfNote', page: currentPage, annotationId: selected.annotationId }
              ]);
              setSelectedNote(undefined);
            }}
            type="text"
          >
            删除此批注
          </ConfirmActionButton>
        </aside>
      ) : null}
    </div>
  );
}
