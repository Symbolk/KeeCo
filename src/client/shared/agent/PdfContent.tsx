import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@keeco/components/basic';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { loadPdf, usePdfPage } from './pdfRendering';
import './PdfContent.css';

/** Read-only bytes from an existing file owner; no iframe, import, or separate document state. */
export function PdfContent({
  url,
  name,
  onFailure
}: {
  url?: string;
  name: string;
  onFailure: (message: string) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const failure = useRef(onFailure);
  failure.current = onFailure;
  const { viewport, rendering, renderError, frame, canvas } = usePdfPage(pdf, page);
  useEffect(() => {
    const controller = new AbortController();
    let destroy: (() => Promise<void>) | undefined;
    setPdf(undefined);
    setPage(1);
    setError('');
    if (!url) return;
    void (async () => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error('PDF 文件读取失败。');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (controller.signal.aborted) return;
      const task = await loadPdf(bytes);
      destroy = () => task.destroy();
      if (controller.signal.aborted) {
        await task.destroy();
        return;
      }
      const loaded = await task.promise;
      if (!controller.signal.aborted) setPdf(loaded);
    })().catch((cause) => {
      if (controller.signal.aborted) return;
      const message = cause instanceof Error ? cause.message : 'PDF 无法载入。';
      setError(message);
      failure.current(message);
    });
    return () => {
      controller.abort();
      void destroy?.().catch(() => {});
    };
  }, [url]);
  useEffect(() => {
    if (renderError) failure.current(renderError);
  }, [renderError]);
  return (
    <div className="pdf-content" aria-label={`PDF：${name}`}>
      {error || renderError ? <p role="alert">{error || renderError}</p> : null}
      <div className="pdf-content-frame" ref={frame}>
        {!pdf && !error ? <p role="status">正在载入 PDF 页面…</p> : null}
        <canvas
          ref={canvas}
          role="img"
          aria-label={`PDF 第 ${page} 页`}
          aria-busy={rendering}
          style={{
            width: viewport?.width || 1,
            height: viewport?.height || 1,
            visibility: viewport ? 'visible' : 'hidden'
          }}
        />
      </div>
      {pdf && pdf.numPages > 1 ? (
        <div className="pdf-content-controls" role="toolbar" aria-label="PDF 翻页">
          {page > 1 ? (
            <Button type="text" aria-label="PDF 上一页" onClick={() => setPage(page - 1)}>
              <ChevronLeft size={15} />
            </Button>
          ) : null}
          <span aria-live="polite">
            {page} / {pdf.numPages}
          </span>
          {page < pdf.numPages ? (
            <Button type="text" aria-label="PDF 下一页" onClick={() => setPage(page + 1)}>
              <ChevronRight size={15} />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
