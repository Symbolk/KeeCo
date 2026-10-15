import {
  applyCommands,
  composeDeck,
  createPresentation,
  displayList,
  exportUnmodified,
  inspectDocument,
  openDocument,
  renderSvg,
  OfficeError,
  COMMAND_REGISTRY,
  DECK_THEMES,
  parseZip,
  parseXml,
  walkElements,
  SLIDE_LAYOUTS,
  type KernelHost,
  type XmlElement
} from '@keeco/office-kernel';
import { createNodeHost } from '@keeco/office-kernel/node-host';
import { MAX_DOCUMENT_BYTES, validDocumentSourceName } from '@keeco/document';
import { OoxmlPackage } from './ooxml-package.js';
import { decodeTextSource, TextFormatEngine } from './text-format.js';
import { DocxFormatEngine } from './docx-format.js';
import { XlsxFormatEngine } from './xlsx-format.js';
import { PdfFormatEngine } from './pdf-format.js';
export { reverseOoxml } from './ooxml-inverse.js';

/** Honest layout export page budget shared by the Word/Excel/PPT converters. */
const MAX_PDF_PAGES = 200;

/** Per-format capabilities report only engines mounted in the compute host. */

export type OfficeFormat = 'pptx' | 'docx' | 'xlsx' | 'pdf' | 'markdown' | 'text' | 'code';

export interface FormatDescriptor {
  name: OfficeFormat;
  title: string;
  extension: string;
  mediaType: string;
  editable: boolean;
  composable: boolean;
  creatable: boolean;
  /** false until the engine and original editor journey are both verified. */
  available: boolean;
}

export const FORMATS: Record<OfficeFormat, FormatDescriptor> = {
  pptx: {
    name: 'pptx',
    title: 'Presentation',
    extension: '.pptx',
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    editable: true,
    composable: true,
    creatable: true,
    available: true
  },
  docx: {
    name: 'docx',
    title: 'Word document',
    extension: '.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    editable: true,
    composable: true,
    creatable: true,
    available: true
  },
  xlsx: {
    name: 'xlsx',
    title: 'Workbook',
    extension: '.xlsx',
    mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    editable: true,
    composable: false,
    creatable: true,
    available: true
  },
  pdf: {
    name: 'pdf',
    title: 'PDF',
    extension: '.pdf',
    mediaType: 'application/pdf',
    editable: false,
    composable: false,
    creatable: false,
    available: true
  },
  markdown: {
    name: 'markdown',
    title: 'Markdown document',
    extension: '.md',
    mediaType: 'text/markdown',
    editable: true,
    composable: false,
    creatable: true,
    available: true
  },
  text: {
    name: 'text',
    title: 'Plain text document',
    extension: '.txt',
    mediaType: 'text/plain',
    editable: true,
    composable: false,
    creatable: true,
    available: true
  },
  code: {
    name: 'code',
    title: 'Source file',
    extension: '.txt',
    mediaType: 'text/plain',
    editable: true,
    composable: false,
    creatable: true,
    available: true
  }
};

export function isOfficeFormat(value: string): value is OfficeFormat {
  return Object.prototype.hasOwnProperty.call(FORMATS, value);
}

export function isSourceFormat(format: OfficeFormat): format is 'markdown' | 'text' | 'code' {
  return format === 'markdown' || format === 'text' || format === 'code';
}

const SOURCE_EXTENSIONS = new Map<string, OfficeFormat>([
  ['md', 'markdown'],
  ['markdown', 'markdown'],
  ['txt', 'text'],
  ...[
    'go',
    'ts',
    'tsx',
    'js',
    'jsx',
    'html',
    'htm',
    'css',
    'mjs',
    'cjs',
    'py',
    'java',
    'sql',
    'sh',
    'bash',
    'zsh',
    'fish',
    'ps1',
    'bat',
    'cmd',
    'rs',
    'c',
    'h',
    'cc',
    'cpp',
    'hpp',
    'cs',
    'rb',
    'php',
    'swift',
    'kt',
    'kts',
    'scala',
    'lua',
    'r'
  ].map((extension): [string, OfficeFormat] => [extension, 'code'])
]);

export function formatForFilename(name: string): OfficeFormat | null {
  if (!validDocumentSourceName(name)) return null;
  const dot = name.lastIndexOf('.');
  if (dot < 1) return null;
  const extension = name.slice(dot + 1).toLowerCase();
  if (SOURCE_EXTENSIONS.has(extension)) return SOURCE_EXTENSIONS.get(extension)!;
  if (['pptx', 'ppt', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'pot'].includes(extension))
    return 'pptx';
  if (['docx', 'doc', 'docm', 'dotx', 'dotm', 'dot'].includes(extension)) return 'docx';
  if (['xlsx', 'xls', 'xlsm', 'xltx', 'xltm', 'xlt'].includes(extension)) return 'xlsx';
  return extension === 'pdf' ? 'pdf' : null;
}

/**
 * Legacy attachmentFormat trusts bytes over names: OOXML/PDF detect from the
 * content; markdown/text/code are accepted as their declared alias. A
 * filename extension, when present, must alias to the same format.
 */
export function resolveFormat(content: Uint8Array, stored: OfficeFormat | ''): OfficeFormat | null {
  if (content.length === 0 || content.length > MAX_DOCUMENT_BYTES) return null;
  if (stored !== '' && isSourceFormat(stored)) {
    if (content[0] === 0x50 && content[1] === 0x4b) return null;
    if (content[0] === 0x25 && content[1] === 0x50 && content[2] === 0x44 && content[3] === 0x46)
      return null;
    try {
      decodeTextSource(content);
      return stored;
    } catch {
      return null;
    }
  }
  let detected: OfficeFormat | null = null;
  if (
    content.length > 4 &&
    content[0] === 0x25 &&
    content[1] === 0x50 &&
    content[2] === 0x44 &&
    content[3] === 0x46 &&
    content[4] === 0x2d
  )
    detected = 'pdf';
  else {
    try {
      const parts = new Set(parseZip(content).entries.map((entry) => entry.name));
      const matches = [
        parts.has('ppt/presentation.xml') ? 'pptx' : null,
        parts.has('word/document.xml') ? 'docx' : null,
        parts.has('xl/workbook.xml') ? 'xlsx' : null
      ].filter((format): format is OfficeFormat => format !== null);
      if (matches.length === 1) detected = matches[0]!;
    } catch {
      return null;
    }
  }
  return stored === '' || stored === detected ? detected : null;
}

export function resolveImportFormat(content: Uint8Array, name: string): OfficeFormat | null {
  const alias = formatForFilename(name);
  if (name.lastIndexOf('.') > 0 && alias === null) return null;
  const binary = resolveFormat(content, '');
  if (binary) return alias === null || alias === binary ? binary : null;
  return alias && isSourceFormat(alias) ? resolveFormat(content, alias) : null;
}

/**
 * The per-format document model seam from runtime/engine.go. PPTX routes to
 * the embedded kernel; each other format owns its implemented operations and
 * refuses incomplete ones without advertising a partial engine as ready.
 */
export interface EngineResult {
  document: Uint8Array;
  metadata: unknown;
}

/** Legacy render metadata: exactly one slide, svg inline, plus F3 coverage.
 *  The service also publishes the bytes as a preview attachment (Go did);
 *  HTTP callers consume `preview` and download, they do not rely on the
 *  inline copy. */
export interface RenderResult {
  svg: string;
  slideId: string;
  f3: 'pass' | 'fail';
  profile: string;
  coverage: { total: number; rendered: number; missing: string[]; unsupportedVisuals: string[] };
}

export interface FormatEngine {
  readonly descriptor: FormatDescriptor;
  capabilities(): unknown;
  create(title: string, theme: string, blank?: boolean): EngineResult;
  inspect(content: Uint8Array, host: KernelHost): EngineResult;
  apply(
    content: Uint8Array,
    commands: unknown,
    host: KernelHost,
    assets: Map<string, Uint8Array>
  ): EngineResult;
  compose(content: Uint8Array, plan: unknown, host: KernelHost): EngineResult;
  export(content: Uint8Array, host: KernelHost): EngineResult;
  render(content: Uint8Array, target: string, host: KernelHost): RenderResult;
}

class PptxEngine implements FormatEngine {
  readonly descriptor = FORMATS.pptx;

  capabilities(): unknown {
    return {
      format: 'pptx',
      protocolVersion: 'office.commands.v1',
      themes: Object.keys(DECK_THEMES),
      layouts: SLIDE_LAYOUTS,
      commands: COMMAND_REGISTRY
    };
  }

  create(title: string, theme: string, blank = false): EngineResult {
    const content = createPresentation(title, theme === '' ? undefined : (theme as never), blank);
    return { document: content, metadata: inspectView(content) };
  }

  inspect(content: Uint8Array): EngineResult {
    // The kernel parses and validates; the canonical bytes of an unmodified
    // package are the input bytes themselves (raw local records preserved).
    return { document: content, metadata: inspectView(content) };
  }

  apply(
    content: Uint8Array,
    commands: unknown,
    host: KernelHost,
    assets: Map<string, Uint8Array>
  ): EngineResult {
    const assetHost: KernelHost = {
      ...host,
      asset(id: string): Uint8Array {
        const bytes = assets.get(id);
        if (!bytes) throw new Error(`office: asset ${id} is not authorized for this invocation`);
        return bytes;
      }
    };
    const opened = openDocument(content, assetHost);
    const output = applyCommands(opened, commands as never, assetHost);
    return {
      document: output.output,
      metadata: { inspect: inspectDocument(openDocument(output.output, assetHost)) }
    };
  }

  compose(content: Uint8Array, plan: unknown, host: KernelHost): EngineResult {
    const commands = composeDeck(plan as never);
    return this.apply(content, commands, host, new Map());
  }

  export(content: Uint8Array): EngineResult {
    return { document: exportUnmodified(openDocument(content, DIRECT_HOST)), metadata: {} };
  }

  render(content: Uint8Array, target: string): RenderResult {
    const opened = openDocument(content, DIRECT_HOST);
    // Legacy kernel contract: one slide per render, defaulting to the first;
    // an unknown slide is targetMissing, never a silent empty vector.
    const slideId = target !== '' ? target : (opened.model.slides[0]?.slideId ?? '');
    if (slideId === '' || !opened.model.slides.some((slide) => slide.slideId === slideId))
      throw new OfficeError('targetMissing', 'Slide not found.');
    const list = displayList(opened.model, slideId, opened.parts);
    return {
      svg: renderSvg(list),
      slideId,
      f3: list.coverage.missing.length === 0 ? 'pass' : 'fail',
      profile: list.profile,
      coverage: { ...list.coverage, unsupportedVisuals: list.unsupportedVisuals }
    };
  }

  /** Honest PPT → PDF (D-05): every visible slide renders through the same
   *  display list the editor preview uses, rasterized into one PDF page per
   *  slide. Hidden slides are excluded like a print run; text in the PDF is
   *  raster (not selectable) and F3 coverage gaps ride the metadata instead
   *  of being dropped silently. */
  async renderPdf(
    content: Uint8Array,
    options?: import('./pdf-options.js').PdfExportOptions
  ): Promise<EngineResult> {
    const opened = openDocument(content, DIRECT_HOST);
    const visible = opened.model.slides.filter((slide) => !slide.hidden);
    if (visible.length === 0)
      throw new OfficeError('packageInvalid', 'Presentation has no visible slides.');
    if (visible.length > MAX_PDF_PAGES)
      throw new OfficeError(
        'unsupportedFeature',
        `Presentation exceeds the PDF page budget (${visible.length} > ${MAX_PDF_PAGES}).`
      );
    // D-05: a slide range indexes VISIBLE positions (hidden slides never
    // count, matching the print run); the bounds are the renderer's to judge.
    const range = options?.pageRange;
    if (range && range.from > visible.length)
      throw new OfficeError(
        'operationInvalid',
        `office: slide range ${range.from}–${range.to} exceeds the presentation's ${visible.length} visible slides`
      );
    const slides = range
      ? visible.slice(range.from - 1, Math.min(range.to, visible.length))
      : visible;
    const { PDFDocument, loadImage } = await import('@napi-rs/canvas');
    const title = deckTitle(content);
    const pdf = new PDFDocument(title !== '' ? { title } : undefined);
    const missing: string[] = [];
    const pageSizes: Array<{ slideId: string; widthPt: number; heightPt: number }> = [];
    for (const slide of slides) {
      const list = displayList(opened.model, slide.slideId, opened.parts);
      missing.push(...list.coverage.missing);
      // Slide coordinates are 96 dpi pixels; PDF pages are 72 dpi points.
      const widthPt = (list.width * 3) / 4;
      const heightPt = (list.height * 3) / 4;
      const image = await loadImage(Buffer.from(renderSvg(list)));
      const ctx = pdf.beginPage(widthPt, heightPt) as import('@napi-rs/canvas').SKRSContext2D;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, widthPt, heightPt);
      ctx.drawImage(image, 0, 0, widthPt, heightPt);
      pdf.endPage();
      pageSizes.push({ slideId: slide.slideId, widthPt, heightPt });
    }
    return {
      document: new Uint8Array(pdf.close()),
      metadata: {
        pdf: {
          pageCount: pageSizes.length,
          hiddenSlides: opened.model.slides.length - visible.length,
          rasterized: true,
          pages: pageSizes,
          substitutedFonts: [],
          unsupported: [...new Set(missing)],
          ...(range
            ? {
                pdfOptions: { pageRange: { from: range.from, to: range.to, total: visible.length } }
              }
            : {})
        }
      }
    };
  }
}

/** Base compute host: Node crypto/zlib; the service runs it inside the worker. */
const DIRECT_HOST: KernelHost = createNodeHost();

/** The deck's declared title from docProps/core.xml, for the PDF metadata. */
function deckTitle(content: Uint8Array): string {
  const archive = new OoxmlPackage(content);
  if (!archive.has('docProps/core.xml')) return '';
  const DC = 'http://purl.org/dc/elements/1.1/';
  let title = '';
  walkElements(parseXml(archive.part('docProps/core.xml')), (element) => {
    if (title === '' && element.ns === DC && element.localName === 'title') {
      let collected = '';
      const visit = (node: XmlElement): void => {
        for (const child of node.children) {
          if (child.kind === 'text') collected += child.text;
          else if (child.kind === 'element') visit(child);
        }
      };
      visit(element);
      title = collected.trim();
    }
  });
  return title;
}

export const pptxEngine: FormatEngine = new PptxEngine();
export const docxEngine = new DocxFormatEngine();
export const xlsxEngine = new XlsxFormatEngine();
export const pdfEngine = new PdfFormatEngine();

/** Small, fixed blank templates for human file creation; no model or assets involved. */
export function createBlankOfficeDocument(
  format: 'docx' | 'xlsx' | 'pptx' | 'markdown' | 'text',
  title: string
): Uint8Array {
  if (format === 'docx') return docxEngine.create(title, '', true).document;
  if (format === 'xlsx') return xlsxEngine.create(title, '', true).document;
  if (format === 'pptx') return pptxEngine.create(title, '', true).document;
  return new TextEncoder().encode('\n');
}

export function engineForFormat(
  format: OfficeFormat
): FormatEngine | TextFormatEngine | DocxFormatEngine | XlsxFormatEngine | PdfFormatEngine {
  if (format === 'pptx') return pptxEngine;
  if (format === 'docx') return docxEngine;
  if (format === 'xlsx') return xlsxEngine;
  if (format === 'pdf') return pdfEngine;
  if (isSourceFormat(format)) return new TextFormatEngine(format);
  throw new Error(`office: format ${format} engine is pending P14-5c`);
}

function inspectView(content: Uint8Array): unknown {
  return inspectDocument(openDocument(content, DIRECT_HOST));
}
