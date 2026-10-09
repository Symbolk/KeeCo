import { MAX_DOCUMENT_BYTES, type PdfRegion } from '@keeco/document';
import { OfficeError } from '@keeco/office-kernel';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { parsePdfInspectTarget, type PdfInspectTarget } from './review-scope.js';

const MAX_PAGES = 1_000;
const MAX_ANNOTATIONS_PER_PAGE = 2_000;
const MAX_ANNOTATIONS_TOTAL = 10_000;

interface PdfResult {
  document: Uint8Array;
  metadata: Record<string, unknown>;
}

function invalid(message = 'PDF cannot be parsed within the supported limits.'): never {
  throw new OfficeError('packageInvalid', message);
}

function unsupported(operation: string): never {
  throw new OfficeError('operationUnsupported', `PDF ${operation} is not available yet.`);
}

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function annotationText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && 'str' in value) {
    const text = (value as { str?: unknown }).str;
    if (typeof text === 'string') return text;
  }
  return '';
}

/** Only expose a whole PDF.js text item when its glyph box is wholly inside
 * the sealed display-space region. Partial overlap cannot safely reveal the
 * whole string because one item may span both sides of the review boundary. */
function positionedRegionText(
  item: { dir: string; transform: number[]; width: number },
  style: { vertical: boolean; ascent: number; descent: number } | undefined,
  viewport: readonly number[],
  region: PdfRegion
): 'inside' | 'outside' | 'partial' | 'unavailable' {
  const transform = item.transform;
  const ascent = style?.ascent;
  const descent = style?.descent;
  if (
    item.dir !== 'ltr' ||
    style?.vertical !== false ||
    typeof ascent !== 'number' ||
    typeof descent !== 'number' ||
    !Number.isFinite(ascent) ||
    !Number.isFinite(descent) ||
    ascent <= 0 ||
    descent > 0 ||
    !Number.isFinite(item.width) ||
    item.width <= 0 ||
    transform.length !== 6 ||
    viewport.length !== 6 ||
    !transform.every(Number.isFinite) ||
    !viewport.every(Number.isFinite)
  )
    return 'unavailable';
  const [va, vb, vc, vd, ve, vf] = viewport;
  const [ta, tb, tc, td, te, tf] = transform;
  const a = va! * ta! + vc! * tb!;
  const b = vb! * ta! + vd! * tb!;
  const c = va! * tc! + vc! * td!;
  const d = vb! * tc! + vd! * td!;
  const x = va! * te! + vc! * tf! + ve!;
  const y = vb! * te! + vd! * tf! + vf!;
  const advanceScale = Math.hypot(a, b);
  if (!Number.isFinite(advanceScale) || advanceScale <= 0) return 'unavailable';
  const dx = (a / advanceScale) * item.width;
  const dy = (b / advanceScale) * item.width;
  const corners: Array<[number, number]> = [
    [x + c * descent, y + d * descent],
    [x + c * ascent, y + d * ascent],
    [x + dx + c * descent, y + dy + d * descent],
    [x + dx + c * ascent, y + dy + d * ascent]
  ];
  if (corners.some(([px, py]) => !Number.isFinite(px) || !Number.isFinite(py)))
    return 'unavailable';
  const xs = corners.map(([px]) => px);
  const ys = corners.map(([, py]) => py);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  if (
    left >= region.xMinPt &&
    right <= region.xMaxPt &&
    top >= region.yMinPt &&
    bottom <= region.yMaxPt
  )
    return 'inside';
  if (
    right <= region.xMinPt ||
    left >= region.xMaxPt ||
    bottom <= region.yMinPt ||
    top >= region.yMaxPt
  )
    return 'outside';
  return 'partial';
}

async function withPdf<T>(
  content: Uint8Array,
  read: (pdf: PDFDocumentProxy) => Promise<T>
): Promise<T> {
  if (
    content.length < 8 ||
    content.length > MAX_DOCUMENT_BYTES ||
    content[0] !== 0x25 ||
    content[1] !== 0x50 ||
    content[2] !== 0x44 ||
    content[3] !== 0x46 ||
    content[4] !== 0x2d
  )
    invalid();
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading = getDocument({
    data: Uint8Array.from(content),
    enableXfa: false,
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: true,
    maxImageSize: 32_000_000,
    verbosity: 0
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages < 1 || pdf.numPages > MAX_PAGES) invalid('PDF must contain 1–1000 pages.');
    return await read(pdf);
  } catch (error) {
    if (error instanceof OfficeError) throw error;
    invalid();
  } finally {
    await loading.destroy();
  }
}

/**
 * Bounded, preserve-only PDF computation. The existing editor requires native
 * note/page mutations before the format can be advertised as available; this
 * reader deliberately reports editable:false until those operations land.
 */
export class PdfFormatEngine {
  /** Bounded page images for model vision; original PDF bytes remain untouched. */
  async renderPages(content: Uint8Array, options: { fromPage?: number; count?: number } = {}) {
    const fromPage = options.fromPage ?? 1;
    const count = options.count ?? 1;
    if (
      !Number.isSafeInteger(fromPage) ||
      fromPage < 1 ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > 4
    )
      invalid('Select one to four PDF pages per read.');
    return withPdf(content, async (pdf) => {
      if (fromPage > pdf.numPages) invalid('PDF page is out of range.');
      const { createCanvas } = await import('@napi-rs/canvas');
      const pages: Array<{ page: number; width: number; height: number; png: string }> = [];
      for (
        let pageNumber = fromPage;
        pageNumber < fromPage + count && pageNumber <= pdf.numPages;
        pageNumber++
      ) {
        const page = await pdf.getPage(pageNumber);
        const natural = page.getViewport({ scale: 1 });
        if (!finitePositive(natural.width) || !finitePositive(natural.height)) invalid();
        const viewport = page.getViewport({
          scale: Math.min(2, 2048 / Math.max(natural.width, natural.height))
        });
        const width = Math.ceil(viewport.width),
          height = Math.ceil(viewport.height);
        const canvas = createCanvas(width, height);
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
          viewport
        }).promise;
        pages.push({
          page: pageNumber,
          width,
          height,
          png: canvas.toBuffer('image/png').toString('base64')
        });
        page.cleanup();
      }
      return {
        pageCount: pdf.numPages,
        pages,
        nextPage: fromPage + pages.length <= pdf.numPages ? fromPage + pages.length : null,
        coverage: fromPage === 1 && pages.length === pdf.numPages ? 'complete' : 'partial'
      };
    });
  }

  capabilities(): Record<string, unknown> {
    return {
      format: 'pdf',
      protocolVersion: 'office.commands.v1',
      commands: [],
      editable: false,
      composable: false,
      creatable: false,
      readonly: true
    };
  }

  create(): never {
    return unsupported('create');
  }

  async inspect(content: Uint8Array, rawTarget?: PdfInspectTarget): Promise<PdfResult> {
    const target = parsePdfInspectTarget(rawTarget);
    if (target === undefined)
      throw new OfficeError('operationInvalid', 'Invalid PDF inspect target.');
    return withPdf(content, async (pdf) => {
      const pages: Array<Record<string, unknown>> = [];
      const text: string[] = [];
      const textTruncated = false;
      let annotationCount = 0;
      let regionPositionStatus: 'available' | 'partial' | 'unavailable' = 'unavailable';
      for (let number = 1; number <= pdf.numPages; number += 1) {
        const page = await pdf.getPage(number);
        const xMin = page.view[0]!;
        const yMin = page.view[1]!;
        const xMax = page.view[2]!;
        const yMax = page.view[3]!;
        if (
          !Number.isFinite(xMin) ||
          !Number.isFinite(yMin) ||
          !Number.isFinite(xMax) ||
          !Number.isFinite(yMax) ||
          !finitePositive(xMax - xMin) ||
          !finitePositive(yMax - yMin)
        )
          invalid('PDF page geometry is invalid.');
        const viewport = page.getViewport({ scale: 1 });
        if (!finitePositive(viewport.width) || !finitePositive(viewport.height))
          invalid('PDF display geometry is invalid.');
        const rawAnnotations = await page.getAnnotations();
        if (rawAnnotations.length > MAX_ANNOTATIONS_PER_PAGE)
          invalid('PDF has too many annotations on one page.');
        annotationCount += rawAnnotations.length;
        if (annotationCount > MAX_ANNOTATIONS_TOTAL) invalid('PDF has too many annotations.');
        const annotations = rawAnnotations.map((raw) => {
          const item = raw as unknown as Record<string, unknown>;
          const rect = Array.isArray(item['rect']) ? item['rect'] : [];
          return {
            annotationId: typeof item['id'] === 'string' ? item['id'] : '',
            objectNumber:
              typeof item['id'] === 'string' && /^\d+R$/.test(item['id'])
                ? Number.parseInt(item['id'], 10)
                : 0,
            type: typeof item['subtype'] === 'string' ? item['subtype'] : 'unknown',
            text: annotationText(item['contentsObj'] ?? item['contents']),
            rect: rect.length === 4 && rect.every((value) => Number.isFinite(value)) ? rect : [],
            editable: false
          };
        });
        const pageMetadata: Record<string, unknown> = {
          page: number,
          widthPt: xMax - xMin,
          heightPt: yMax - yMin,
          displayWidthPt: viewport.width,
          displayHeightPt: viewport.height,
          viewBox: [xMin, yMin, xMax, yMax],
          rotation: page.rotate,
          annotations
        };
        pages.push(pageMetadata);
        if (
          !textTruncated &&
          (target === null || target.page === number) &&
          !target?.annotationId
        ) {
          const extracted = await page.getTextContent();
          const region = target?.page === number ? target.region : undefined;
          let positioned = 0;
          let uncertain = 0;
          for (const item of extracted.items) {
            if (!('str' in item) || typeof item.str !== 'string' || item.str === '') continue;
            if (region) {
              const location = positionedRegionText(
                item,
                extracted.styles[item.fontName],
                viewport.transform,
                region
              );
              if (location === 'unavailable' || location === 'partial') uncertain += 1;
              else positioned += 1;
              if (location !== 'inside') continue;
            }
            if (text.length > 0) text.push(' ');
            text.push(item.str);
          }
          if (region) {
            regionPositionStatus =
              positioned === 0 && uncertain > 0
                ? 'unavailable'
                : uncertain > 0
                  ? 'partial'
                  : 'available';
            pageMetadata['text'] = text.join('').trim();
            pageMetadata['truncated'] = textTruncated;
            pageMetadata['textPositionStatus'] = regionPositionStatus;
          }
        }
        if (target?.page === number && !target.region && !target.annotationId) {
          pageMetadata['text'] = text.join('').trim();
          pageMetadata['truncated'] = textTruncated;
          pageMetadata['textPositionStatus'] = 'unavailable';
        }
        page.cleanup();
      }
      const metadata = await pdf.getMetadata();
      const info = metadata.info as Record<string, unknown>;
      if (target !== null) {
        const selected = pages[target.page - 1];
        if (!selected) throw new OfficeError('targetMissing', 'PDF page not found.');
        if (target.region) {
          if (
            target.region.xMaxPt > (selected['displayWidthPt'] as number) ||
            target.region.yMaxPt > (selected['displayHeightPt'] as number)
          )
            throw new OfficeError('operationInvalid', 'PDF region is outside the selected page.');
          selected['annotations'] = [];
        }
        if (target.annotationId) {
          const annotation = (selected['annotations'] as Array<Record<string, unknown>>).find(
            (item) => item['annotationId'] === target.annotationId
          );
          if (!annotation) throw new OfficeError('targetMissing', 'PDF annotation not found.');
          selected['annotations'] = [annotation];
        }
      }
      return {
        document: content,
        metadata: {
          kind: 'pdf',
          title: typeof info['Title'] === 'string' ? info['Title'] : '',
          pageCount: pdf.numPages,
          pages: target === null ? pages : [pages[target.page - 1]],
          editable: false,
          readOnlyCode: 'unsupported',
          readOnlyReason: 'PDF page and annotation editing is not available yet.',
          ...(target === null ? { text: text.join('').trim() } : { partial: true, target }),
          textExtraction:
            target === null
              ? 'pdfjs'
              : target.region
                ? regionPositionStatus === 'unavailable'
                  ? 'unavailable'
                  : 'pdfjsRegion'
                : target.annotationId
                  ? 'unavailable'
                  : 'pdfjsPage',
          textTruncated,
          statistics: { pages: pdf.numPages }
        }
      };
    });
  }

  apply(): never {
    return unsupported('apply');
  }

  compose(): never {
    return unsupported('compose');
  }

  async export(content: Uint8Array): Promise<PdfResult> {
    await withPdf(content, async () => undefined);
    return { document: content, metadata: { kind: 'pdf', title: '' } };
  }

  async render(content: Uint8Array): Promise<{ pdfBytes: Uint8Array }> {
    await withPdf(content, async () => undefined);
    return { pdfBytes: content };
  }
}
