import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState } from 'react';

export async function loadPdf(bytes: Uint8Array) {
  const engine = await import('pdfjs-dist');
  engine.GlobalWorkerOptions.workerSrc = workerUrl;
  return engine.getDocument({
    data: bytes,
    enableXfa: false,
    useSystemFonts: true,
    stopAtErrors: true,
    maxImageSize: 32_000_000
  });
}

/** Shared canvas renderer. File owners supply bytes; this module never creates or saves files. */
export function usePdfPage(pdf: PDFDocumentProxy | undefined, currentPage: number) {
  const [viewport, setViewport] = useState<ReturnType<PDFPageProxy['getViewport']>>();
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState('');
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    setViewport(undefined);
    setRenderError('');
    setRendering(true);
  }, [pdf]);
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
    setRenderError('');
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
        setRenderError(reason instanceof Error ? reason.message : '页面渲染失败。');
        setRendering(false);
      }
    });
    return () => {
      active = false;
      cancel?.();
    };
  }, [pdf, currentPage, bounds]);

  return { viewport, rendering, renderError, frame, canvas };
}
