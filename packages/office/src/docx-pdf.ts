import type { Image, SKRSContext2D } from '@napi-rs/canvas';
import { OfficeError } from '@keeco/office-kernel';
import { OoxmlPackage } from './ooxml-package.js';
import { mmToPt, type PdfExportOptions } from './pdf-options.js';

/**
 * Word → PDF conversion over the engine's own inspect view (FLOW-AT-10).
 *
 * This is an honest layout, not a pixel-perfect Word clone: paragraphs flow
 * with the declared page size, orientation and margins; explicit page breaks
 * and natural overflow paginate; headers/footers repeat with live PAGE
 * numbers; images decode from the package. Anything the converter cannot
 * represent is reported in the result (substituted fonts, skipped media)
 * instead of being dropped silently — degradation must stay visible.
 */

const MAX_PDF_PAGES = 200;
/** Skia resolves these per platform; the stack keeps CJK + Latin readable. */
const FALLBACK_STACK =
  '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",sans-serif';
const DEFAULT_SIZE_PT = 11;
const CELL_SIZE_PT = 10.5;
const DEFAULT_LINE_FACTOR = 1.3;
const LINK_COLOR = '#0563c1';

interface RunFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSizePt?: number;
  textColor?: string;
  fontLatin?: string;
  fontEa?: string;
}
interface RunView {
  text: string;
  format?: RunFormat;
}
interface BlockFormat extends RunFormat {
  align?: string;
  lineSpacingPercent?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  firstLineChars?: number;
  indentLeftChars?: number;
}
interface ListView {
  kind: string;
  marker: string;
  level: number;
}
interface BlockView {
  blockId: string;
  type: string;
  text?: string;
  style?: string;
  runs?: RunView[];
  format?: BlockFormat;
  pageBreakBefore?: boolean;
  list?: ListView;
  links?: Array<{ start: number; count: number; url: string }>;
  images?: Array<{ name: string; widthEmu: number; heightEmu: number; media?: string }>;
  /** Table geometry (table blocks) / placement (cell blocks). */
  table?: string;
  row?: number;
  column?: number;
  columnSpan?: number;
  rowSpan?: number;
  continuation?: boolean;
  columnWidths?: number[];
  rowHeights?: Array<number | null>;
  /** Rows declaring <w:trPr><w:cantSplit/> stay atomic across pages. */
  rowCantSplit?: boolean[];
  rows?: number;
  columns?: number;
}
export interface LayoutView {
  title?: string;
  blocks?: BlockView[];
  styles?: Array<{ id: string; default?: boolean; format?: BlockFormat }>;
  decorations?: {
    header: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    footer: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    firstHeader?: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    firstFooter?: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    evenHeader?: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    evenFooter?: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    /** <w:titlePg/>: page 1 renders the first references (blank when absent)
     *  instead of the default ones — Word semantics. */
    differentFirstPage?: boolean;
    /** <w:evenAndOddHeaders/> in settings.xml: even-numbered pages render
     *  the even references (blank when absent) instead of the default ones. */
    evenAndOddHeaders?: boolean;
  };
  pageLayout?: {
    orientation: 'portrait' | 'landscape';
    widthPt: number;
    heightPt: number;
    marginTopPt: number;
    marginBottomPt: number;
    marginLeftPt: number;
    marginRightPt: number;
  };
}

interface Unit {
  text: string;
  font: string;
  size: number;
  color: string;
  underline: boolean;
  width: number;
}
interface TextPrim {
  kind: 'text';
  x: number;
  y: number;
  units: Unit[];
  /** Extra gap after every unit except the last (justified lines). */
  justify?: number;
}
type Prim =
  | TextPrim
  | { kind: 'image'; x: number; y: number; name: string; widthPt: number; heightPt: number }
  | { kind: 'rule'; x1: number; y1: number; x2: number; y2: number; width: number };

export interface DocxPdfMetadata {
  pageCount: number;
  widthPt: number;
  heightPt: number;
  orientation: 'portrait' | 'landscape';
  substitutedFonts: string[];
  /** Families the renderer verified on this host as usable replacements for
   * the substituted ones (batch 32: the export receipt carries them so the
   * client can offer an honest picker instead of silent fallback). */
  availableFonts: string[];
  unsupported: string[];
  /** D-05: the export options as applied. Absent when none were given — the
   *  section's own geometry and every page went in. */
  pdfOptions?: {
    orientation?: 'portrait' | 'landscape';
    marginsPt?: { top: number; right: number; bottom: number; left: number };
    pageRange?: { from: number; to: number; total: number };
  };
}

/** Curated families offered as replacement candidates — CJK first because
 * this is a CJK-first product, then Latin staples. Only candidates the
 * renderer can actually load (GlobalFonts.has) and that are not themselves
 * substituted are reported; the list is intentionally short and predictable
 * rather than a dump of the full system font registry. */
const SUBSTITUTE_FONT_CANDIDATES = [
  '宋体',
  '黑体',
  '楷体',
  '仿宋',
  '微软雅黑',
  '苹方',
  '华文黑体',
  '华文楷体',
  '华文宋体',
  'PingFang SC',
  'Hiragino Sans GB',
  'Songti SC',
  'Kaiti SC',
  'Heiti SC',
  'Noto Sans CJK SC',
  'Noto Serif CJK SC',
  'Source Han Sans SC',
  'Arial',
  'Helvetica',
  'Times New Roman',
  'Georgia',
  'Verdana',
  'Courier New',
  'Calibri',
  'Tahoma'
];

function isCjk(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0x3000 && code <= 0x303f)
  );
}

/** Break a run into atomic units: one CJK character or one Latin word with
 *  its trailing spaces. Leading whitespace stays attached to the next unit so
 *  paragraph starts keep their spacing. */
function tokenize(text: string): string[] {
  const units: string[] = [];
  let word = '';
  for (const char of text) {
    if (isCjk(char)) {
      if (word.trim() !== '') units.push(word);
      word = '';
      units.push(char);
    } else if (/\s/.test(char)) {
      if (word !== '') word += char;
      else if (units.length === 0) word += char;
      else units.push(char);
    } else word += char;
  }
  if (word.trim() !== '') units.push(word);
  return units;
}

export async function renderDocxPdf(
  content: Uint8Array,
  view: LayoutView,
  options?: PdfExportOptions
): Promise<{ bytes: Uint8Array; metadata: DocxPdfMetadata }> {
  const { PDFDocument, GlobalFonts, createCanvas, loadImage } = await import('@napi-rs/canvas');
  // D-05: explicit export options override the section's declared geometry —
  // the paper keeps its size, orientation normalizes it, margins replace it.
  const declared = view.pageLayout ?? {
    orientation: 'portrait' as const,
    widthPt: 595.3,
    heightPt: 841.9,
    marginTopPt: 72,
    marginBottomPt: 72,
    marginLeftPt: 90,
    marginRightPt: 90
  };
  const layout = { ...declared };
  if (options?.orientation === 'portrait') {
    layout.widthPt = Math.min(declared.widthPt, declared.heightPt);
    layout.heightPt = Math.max(declared.widthPt, declared.heightPt);
    layout.orientation = 'portrait';
  } else if (options?.orientation === 'landscape') {
    layout.widthPt = Math.max(declared.widthPt, declared.heightPt);
    layout.heightPt = Math.min(declared.widthPt, declared.heightPt);
    layout.orientation = 'landscape';
  }
  if (options?.margins) {
    layout.marginTopPt = mmToPt(options.margins.top);
    layout.marginRightPt = mmToPt(options.margins.right);
    layout.marginBottomPt = mmToPt(options.margins.bottom);
    layout.marginLeftPt = mmToPt(options.margins.left);
  }
  const blocks = view.blocks ?? [];
  const measure = createCanvas(1, 1).getContext('2d');

  const styleFormat = (styleId: string | undefined): BlockFormat => {
    if (!styleId) return {};
    const named = view.styles?.find((style) => style.id === styleId)?.format ?? {};
    const base = view.styles?.find((style) => style.default)?.format ?? {};
    return { ...base, ...named };
  };
  const headingSize = (styleId: string | undefined): number | undefined => {
    if (styleId === 'Title') return 28;
    if (styleId === 'Heading1') return 16;
    if (styleId === 'Heading2') return 13;
    if (styleId === 'Heading3') return 12;
    return undefined;
  };

  const substituted = new Set<string>();
  for (const block of blocks) {
    for (const format of [block.format, ...(block.runs ?? []).map((run) => run.format)]) {
      for (const family of [format?.fontLatin, format?.fontEa]) {
        if (family && !GlobalFonts.has(family)) substituted.add(family);
      }
    }
  }
  const stackFor = (family: string | undefined): string =>
    family && !substituted.has(family) ? `"${family}",${FALLBACK_STACK}` : FALLBACK_STACK;
  const availableFonts = SUBSTITUTE_FONT_CANDIDATES.filter(
    (family) => GlobalFonts.has(family) && !substituted.has(family)
  );
  const fontOf = (format: RunFormat | undefined, effective: BlockFormat): string => {
    const merged = { ...effective, ...format } as BlockFormat;
    const cjkGuess = (merged.fontEa ?? '') !== '' || (merged.fontLatin ?? '') === '';
    const family = cjkGuess
      ? (merged.fontEa ?? merged.fontLatin)
      : (merged.fontLatin ?? merged.fontEa);
    return `${merged.italic ? 'italic ' : ''}${merged.bold ? '700 ' : ''}${
      merged.fontSizePt ?? DEFAULT_SIZE_PT
    }px ${stackFor(family)}`;
  };

  interface Line {
    units: Unit[];
    width: number;
  }
  const wrapRuns = (
    runs: RunView[],
    effective: BlockFormat,
    links: BlockView['links'],
    maxWidth: number
  ): Line[] => {
    const raw: Array<{ text: string; format?: RunFormat | undefined; start: number }> = [];
    let offset = 0;
    if (runs.length > 0) {
      for (const run of runs) {
        for (const token of tokenize(run.text)) {
          raw.push({ text: token, format: run.format, start: offset });
          offset += [...token].length;
        }
      }
    }
    const lines: Line[] = [];
    let current: Unit[] = [];
    let width = 0;
    const pushLine = (): void => {
      while (current.length > 0 && current.at(-1)!.text.trim() === '') {
        width -= current.pop()!.width;
      }
      lines.push({ units: current, width });
      current = [];
      width = 0;
    };
    for (const item of raw) {
      const text = item.text.trimEnd();
      measure.font = fontOf(item.format, effective);
      const unitWidth = measure.measureText(text).width;
      const end = item.start + [...item.text].length;
      const linked = (links ?? []).some(
        (link) => item.start < link.start + link.count && end > link.start
      );
      const unit: Unit = {
        text,
        font: fontOf(item.format, effective),
        size: item.format?.fontSizePt ?? effective.fontSizePt ?? DEFAULT_SIZE_PT,
        color: linked ? LINK_COLOR : (item.format?.textColor ?? effective.textColor ?? '#1f2328'),
        underline: linked || Boolean(item.format?.underline ?? effective.underline),
        width: unitWidth
      };
      if (current.length > 0 && width + unitWidth > maxWidth) pushLine();
      current.push(unit);
      width += unitWidth;
    }
    pushLine();
    return lines;
  };

  // Images decode up front so layout knows real draw sizes and failures are
  // reported per part instead of crashing mid page. `media` is the package
  // part path; `name` is only the drawing's display name.
  const archive = new OoxmlPackage(content);
  const images = new Map<string, Image>();
  const unsupported: string[] = [];
  for (const block of blocks) {
    for (const image of block.images ?? []) {
      const part = image.media || image.name;
      if (images.has(part)) continue;
      if (!/\.(png|jpe?g)$/i.test(part)) {
        unsupported.push(`image ${image.name || part}: unsupported media format`);
        continue;
      }
      try {
        images.set(part, await loadImage(Buffer.from(archive.part(part))));
      } catch {
        unsupported.push(`image ${image.name || part}: decode failed`);
      }
    }
  }

  const contentX = layout.marginLeftPt;
  const contentW = Math.max(1, layout.widthPt - layout.marginLeftPt - layout.marginRightPt);
  const top = layout.marginTopPt;
  const bottom = layout.heightPt - layout.marginBottomPt;

  const pages: Prim[][] = [];
  let page: Prim[] = [];
  let y = top;
  const startPage = (): void => {
    pages.push(page);
    if (pages.length > MAX_PDF_PAGES)
      throw new OfficeError(
        'unsupportedFeature',
        `Word PDF export supports at most ${MAX_PDF_PAGES} pages.`
      );
    page = [];
    y = top;
  };

  const decorationPrims = (pageIndex: number): Prim[] => {
    const prims: Prim[] = [];
    for (const kind of ['header', 'footer'] as const) {
      // With <w:titlePg/> page 1 uses the first references; with
      // <w:evenAndOddHeaders/> even-numbered pages use the even ones. A
      // missing variant reference means the decoration is simply absent on
      // that page — never the default content.
      const first = view.decorations?.differentFirstPage === true && pageIndex === 0;
      const even = view.decorations?.evenAndOddHeaders === true && (pageIndex + 1) % 2 === 0;
      const spec = first
        ? ((kind === 'header' ? view.decorations?.firstHeader : view.decorations?.firstFooter) ??
          null)
        : even
          ? ((kind === 'header' ? view.decorations?.evenHeader : view.decorations?.evenFooter) ??
            null)
          : view.decorations?.[kind];
      if (!spec) continue;
      const parts = [
        spec.text !== '' ? spec.text : '',
        spec.pageNumbers ? String(pageIndex + 1) : ''
      ].filter((part) => part !== '');
      if (parts.length === 0) continue;
      const font = `${DEFAULT_SIZE_PT}px ${FALLBACK_STACK}`;
      measure.font = font;
      const space = {
        text: ' ',
        font,
        size: DEFAULT_SIZE_PT,
        color: '#59636e',
        underline: false,
        width: measure.measureText(' ').width
      };
      const units: Unit[] = parts.flatMap((part, index) => {
        const unit: Unit = {
          text: part,
          font,
          size: DEFAULT_SIZE_PT,
          color: '#59636e',
          underline: false,
          width: measure.measureText(part).width
        };
        return index === 0 ? [unit] : [space, unit];
      });
      const width = units.reduce((sum, unit) => sum + unit.width, 0);
      const x =
        spec.align === 'center'
          ? contentX + (contentW - width) / 2
          : spec.align === 'right'
            ? contentX + contentW - width
            : contentX;
      const baseline =
        kind === 'header'
          ? layout.marginTopPt * 0.65
          : layout.heightPt - layout.marginBottomPt * 0.4;
      prims.push({ kind: 'text', x, y: baseline, units });
    }
    return prims;
  };

  const drawParagraph = (block: BlockView): void => {
    if (block.pageBreakBefore && page.length > 0) startPage();
    const style = styleFormat(block.style);
    const effective: BlockFormat = { ...style, ...block.format };
    effective.fontSizePt =
      effective.fontSizePt ?? style.fontSizePt ?? headingSize(block.style) ?? DEFAULT_SIZE_PT;
    if (block.style && /heading|title/i.test(block.style) && effective.bold === undefined)
      effective.bold = true;
    y += effective.spaceBeforePt ?? 0;
    const size = effective.fontSizePt;
    const lineH =
      size *
      (effective.lineSpacingPercent ? effective.lineSpacingPercent / 100 : DEFAULT_LINE_FACTOR);
    const runs =
      block.runs ?? (block.text !== undefined ? [{ text: block.text }] : ([] as RunView[]));
    const listIndent = block.list ? (block.list.level + 1) * size * 1.5 : 0;
    const indentLeft = (effective.indentLeftChars ?? 0) * size + listIndent;
    const firstLine = (effective.firstLineChars ?? 0) * size;
    const marker = block.list?.marker ?? '';
    measure.font = fontOf(undefined, effective);
    const markerWidth = marker ? measure.measureText(marker).width : 0;
    const hang = marker ? markerWidth + size * 0.35 : 0;
    const lines = wrapRuns(runs, effective, block.links, contentW - indentLeft - firstLine);
    if (lines.every((line) => line.units.length === 0)) {
      y += lineH + (effective.spaceAfterPt ?? 0);
      return;
    }
    for (const [index, line] of lines.entries()) {
      if (line.units.length === 0) {
        y += lineH;
        continue;
      }
      if (y + lineH > bottom && page.length > 0) startPage();
      const isFirst = index === 0;
      const avail = contentW - indentLeft - (isFirst ? firstLine : 0);
      const isLastLine = index === lines.length - 1;
      const align = effective.align === 'both' && isLastLine ? 'left' : (effective.align ?? 'left');
      let x = contentX + indentLeft + (isFirst ? firstLine : 0) + (isFirst ? hang : 0);
      if (align === 'center')
        x = contentX + indentLeft + (isFirst ? firstLine : 0) + (avail - line.width) / 2;
      else if (align === 'right')
        x = contentX + indentLeft + (isFirst ? firstLine : 0) + avail - line.width;
      const baseline = y + size;
      if (isFirst && marker) {
        page.push({
          kind: 'text',
          x: contentX + listIndent - size * 1.15,
          y: baseline,
          units: [
            {
              text: marker,
              font: fontOf(undefined, effective),
              size,
              color: effective.textColor ?? '#1f2328',
              underline: false,
              width: markerWidth
            }
          ]
        });
      }
      // A long first-line marker may overhang its wrap width; that is more
      // honest than hiding the marker or reflowing the list.
      const justify =
        effective.align === 'both' && !isLastLine && line.units.length > 1
          ? (avail - line.width) / (line.units.length - 1)
          : 0;
      page.push(
        justify > 0
          ? { kind: 'text', x, y: baseline, units: line.units, justify }
          : { kind: 'text', x, y: baseline, units: line.units }
      );
      y += lineH;
    }
    y += effective.spaceAfterPt ?? 0;
  };

  const drawImages = (block: BlockView): void => {
    for (const image of block.images ?? []) {
      const decoded = images.get(image.media || image.name);
      const widthPt = Math.min(image.widthEmu / 12700, contentW);
      const heightPt = decoded
        ? (widthPt * decoded.height) / Math.max(1, decoded.width)
        : image.heightEmu / 12700;
      if (y + heightPt > bottom && page.length > 0) startPage();
      page.push({
        kind: 'image',
        x: contentX,
        y,
        name: image.media || image.name,
        widthPt,
        heightPt
      });
      y += heightPt + 4;
    }
  };

  /** Rows break across pages line-by-line (Word's default: only a row that
   *  declares cantSplit is atomic, and even that splits when taller than a
   *  full page — clipping would be worse). A row that fits the remaining
   *  space renders exactly as before; each page portion carries its own
   *  vertical rules so no rule ever references another page's coordinates. */
  const drawTable = (table: BlockView, cells: BlockView[]): void => {
    const widths = (table.columnWidths ?? []).map((twips) => twips / 20);
    const totalWidth = widths.reduce((sum, width) => sum + width, 0) || contentW;
    const scale = contentW / totalWidth;
    const columnX = (index: number): number =>
      contentX + widths.slice(0, index).reduce((sum, width) => sum + width * scale, 0);
    const rowCount = Math.max(table.rows ?? 0, ...cells.map((cell) => (cell.row ?? 0) + 1), 1);
    const lineH = CELL_SIZE_PT * DEFAULT_LINE_FACTOR;
    const rowsByIndex: BlockView[][] = Array.from({ length: rowCount }, () => []);
    for (const cell of cells) rowsByIndex[cell.row ?? 0]!.push(cell);
    const horizontal = (yAt: number): void => {
      page.push({
        kind: 'rule',
        x1: contentX,
        y1: yAt,
        x2: columnX(widths.length),
        y2: yAt,
        width: 0.75
      });
    };
    let spanTop = y;
    const verticals = (topY: number, bottomY: number): void => {
      for (let column = 0; column <= widths.length; column += 1) {
        const x = column >= widths.length ? contentX + contentW : columnX(column);
        page.push({ kind: 'rule', x1: x, y1: topY, x2: x, y2: bottomY, width: 0.5 });
      }
    };
    // A span with nothing drawn (the whole table moved on) leaves no rules.
    const closeSpan = (): void => {
      if (y - spanTop > 0.01) verticals(spanTop, y);
    };
    // The top edge lands where the first row actually starts — an atomic
    // first row that moves whole leaves no dangling edge behind.
    let tableStarted = false;
    const beginTable = (): void => {
      if (!tableStarted) {
        horizontal(y);
        tableStarted = true;
      }
    };
    for (const [rowIndex, rowCells] of rowsByIndex.entries()) {
      const wrapped = rowCells
        .filter((cell) => !cell.continuation)
        .map((cell) => {
          const start = cell.column ?? 0;
          const span = cell.columnSpan ?? 1;
          const cellWidth =
            (start + span <= widths.length ? columnX(start + span) : contentX + contentW) -
            columnX(start) -
            6;
          const lines = wrapRuns(
            cell.runs ?? [{ text: cell.text ?? '' }],
            { ...styleFormat(cell.style), ...cell.format, fontSizePt: CELL_SIZE_PT },
            cell.links,
            Math.max(20, cellWidth)
          );
          return { cell, lines, cellWidth };
        });
      const declaredHeight = table.rowHeights?.[rowIndex] ?? null;
      const autoHeight = Math.max(...wrapped.map((item) => item.lines.length * lineH), lineH);
      const rowHeight = Math.max(declaredHeight ? declaredHeight / 20 : 0, autoHeight) + 4;
      const atomic = (table.rowCantSplit?.[rowIndex] ?? false) && rowHeight <= bottom - top;
      const drawCellLines = (topY: number, first: number[], upto: number[]): void => {
        for (const [index, item] of wrapped.entries()) {
          const cellX = columnX(item.cell.column ?? 0) + 3;
          for (const [slot, line] of item.lines.slice(first[index], upto[index]).entries()) {
            const x0 =
              item.cell.format?.align === 'center'
                ? cellX + (item.cellWidth - line.width) / 2
                : cellX;
            page.push({
              kind: 'text',
              x: x0,
              y: topY + 4 + (slot + 0.85) * lineH,
              units: line.units
            });
          }
        }
      };
      if (wrapped.length === 0 || y + rowHeight <= bottom || atomic) {
        // Whole row on one page (fits, must stay atomic and fits a full
        // page, or nothing to lay out): placement identical to a row that
        // simply fits. Anything else — including at a fresh page top — flows
        // through the splitting path below rather than overflowing.
        if (y + rowHeight > bottom && page.length > 0) {
          closeSpan();
          startPage();
          spanTop = y;
        }
        const rowTop = y;
        beginTable();
        drawCellLines(
          rowTop,
          wrapped.map(() => 0),
          wrapped.map((item) => item.lines.length)
        );
        y = rowTop + rowHeight;
        horizontal(y);
        continue;
      }
      // Splittable row: lines flow page by page and every cell continues
      // where it stopped; portions top-align at each split. Declared minimum
      // heights apply to rows rendered whole — a split portion is sized by
      // its content.
      const drawn = wrapped.map(() => 0);
      let portionTop = y;
      while (drawn.some((count, index) => count < wrapped[index]!.lines.length)) {
        if (bottom - y - 4 < lineH && page.length > 0) {
          closeSpan();
          startPage();
          spanTop = y;
          portionTop = y;
          continue;
        }
        const fit = Math.max(1, Math.floor((bottom - y - 4) / lineH));
        const upto = wrapped.map((item, index) => Math.min(item.lines.length, drawn[index]! + fit));
        beginTable();
        drawCellLines(portionTop, drawn, upto);
        const portionLines = Math.max(...upto.map((count, index) => count - drawn[index]!));
        for (const [index, count] of upto.entries()) drawn[index] = count;
        y = portionTop + 4 + portionLines * lineH;
        if (drawn.some((count, index) => count < wrapped[index]!.lines.length)) {
          closeSpan();
          startPage();
          spanTop = y;
          portionTop = y;
        }
      }
      horizontal(y);
    }
    closeSpan();
  };

  // Inspect emits a table's cell paragraphs BEFORE the table block itself,
  // so a table renders at its first cell's position — the table's true place
  // in document order — and the trailing table block is a no-op. (Grouping
  // cells positionally after the table block never matched the real view and
  // silently dropped every table from the copy.)
  const drawnTables = new Set<string>();
  for (const block of blocks) {
    if (block.type === 'cell') {
      const owner = block.table;
      if (owner && !drawnTables.has(owner)) {
        drawnTables.add(owner);
        const tableBlock = blocks.find((item) => item.blockId === owner && item.type === 'table');
        if (tableBlock) {
          if (y + 20 > bottom && page.length > 0) startPage();
          drawTable(
            tableBlock,
            blocks.filter((item) => item.type === 'cell' && item.table === owner)
          );
        }
      }
      continue;
    }
    if (block.type === 'table') continue; // drawn with its cells
    drawParagraph(block);
    drawImages(block);
  }
  startPage();

  // D-05: a page range selects from the laid-out pages. Decorations keep
  // their ORIGINAL page index — an export starting at page 2 renders page
  // 2's default header, never page 1's first-page header.
  const total = pages.length;
  const range = options?.pageRange;
  if (range && range.from > total)
    throw new OfficeError(
      'operationInvalid',
      `office: page range ${range.from}–${range.to} exceeds the document's ${total} pages`
    );
  const selected: Array<{ index: number; prims: Prim[] }> = [];
  for (let index = (range?.from ?? 1) - 1; index < Math.min(range?.to ?? total, total); index += 1)
    selected.push({ index, prims: pages[index]! });

  const pdf = new PDFDocument(view.title ? { title: view.title } : undefined);
  for (const { index, prims } of selected) {
    const ctx = pdf.beginPage(layout.widthPt, layout.heightPt) as SKRSContext2D;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, layout.widthPt, layout.heightPt);
    for (const prim of decorationPrims(index).concat(prims)) {
      if (prim.kind === 'text') {
        let cursor = prim.x;
        for (const unit of prim.units) {
          ctx.font = unit.font;
          ctx.fillStyle = unit.color;
          ctx.fillText(unit.text, cursor, prim.y);
          if (unit.underline) {
            ctx.strokeStyle = unit.color;
            ctx.lineWidth = Math.max(0.4, unit.size / 16);
            ctx.beginPath();
            ctx.moveTo(cursor, prim.y + 1.5);
            ctx.lineTo(cursor + unit.width, prim.y + 1.5);
            ctx.stroke();
          }
          cursor += unit.width + (prim.justify ?? 0);
        }
      } else if (prim.kind === 'image') {
        const decoded = images.get(prim.name);
        if (decoded) ctx.drawImage(decoded, prim.x, prim.y, prim.widthPt, prim.heightPt);
      } else {
        ctx.strokeStyle = '#c9d1d9';
        ctx.lineWidth = prim.width;
        ctx.beginPath();
        ctx.moveTo(prim.x1, prim.y1);
        ctx.lineTo(prim.x2, prim.y2);
        ctx.stroke();
      }
    }
    pdf.endPage();
  }

  return {
    bytes: new Uint8Array(pdf.close()),
    metadata: {
      pageCount: selected.length,
      widthPt: layout.widthPt,
      heightPt: layout.heightPt,
      orientation: layout.orientation,
      substitutedFonts: [...substituted].sort(),
      availableFonts,
      unsupported,
      ...(options
        ? {
            pdfOptions: {
              ...(options.orientation ? { orientation: options.orientation } : {}),
              ...(options.margins
                ? {
                    marginsPt: {
                      top: mmToPt(options.margins.top),
                      right: mmToPt(options.margins.right),
                      bottom: mmToPt(options.margins.bottom),
                      left: mmToPt(options.margins.left)
                    }
                  }
                : {}),
              ...(range ? { pageRange: { from: range.from, to: range.to, total } } : {})
            }
          }
        : {})
    }
  };
}
