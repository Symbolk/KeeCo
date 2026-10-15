import { apiErrorFromResponse, apiRequest, apiResponse } from './client';
import { downloadAgentAttachment } from './agentAttachments';
import { sha256Hex } from '../crypto/sha256';

export type DocumentFormat = 'pptx' | 'docx' | 'xlsx' | 'pdf' | 'markdown' | 'text' | 'code';

export function isSourceDocumentFormat(format?: DocumentFormat): boolean {
  return format === 'markdown' || format === 'text' || format === 'code';
}

const OFFICE_FORMAT_ALIASES: Record<string, DocumentFormat> = {
  pptx: 'pptx',
  ppt: 'pptx',
  pptm: 'pptx',
  ppsx: 'pptx',
  ppsm: 'pptx',
  potx: 'pptx',
  potm: 'pptx',
  pot: 'pptx',
  docx: 'docx',
  doc: 'docx',
  docm: 'docx',
  dotx: 'docx',
  dotm: 'docx',
  dot: 'docx',
  xlsx: 'xlsx',
  xls: 'xlsx',
  xlsm: 'xlsx',
  xltx: 'xlsx',
  xltm: 'xlsx',
  xlt: 'xlsx',
  pdf: 'pdf',
  md: 'markdown',
  markdown: 'markdown',
  text: 'text',
  txt: 'text',
  code: 'code',
  go: 'code',
  ts: 'code',
  tsx: 'code',
  js: 'code',
  jsx: 'code',
  mjs: 'code',
  cjs: 'code',
  py: 'code',
  java: 'code',
  sql: 'code',
  sh: 'code',
  bash: 'code',
  zsh: 'code',
  fish: 'code',
  ps1: 'code',
  bat: 'code',
  cmd: 'code',
  rs: 'code',
  c: 'code',
  h: 'code',
  cc: 'code',
  cpp: 'code',
  hpp: 'code',
  cs: 'code',
  rb: 'code',
  php: 'code',
  swift: 'code',
  kt: 'code',
  kts: 'code',
  scala: 'code',
  lua: 'code',
  r: 'code'
};

/** Map a filename or engine hint — including legacy OLE aliases — onto the
 * native editable format. Unknown hints stay undefined so callers can fall back. */
export function resolveOfficeDocumentFormat(
  ...hints: Array<string | undefined>
): DocumentFormat | undefined {
  for (const hint of hints) {
    const key = hint?.split(/[./]/).filter(Boolean).at(-1)?.toLowerCase();
    if (key && OFFICE_FORMAT_ALIASES[key]) return OFFICE_FORMAT_ALIASES[key];
  }
  return undefined;
}

export interface OfficeElement {
  elementId: string;
  kind: string;
  name: string;
  capability: string;
  text: string;
  paragraphs: { paragraphId: string; text: string }[];
  xEmu?: number;
  yEmu?: number;
  cxEmu?: number;
  cyEmu?: number;
  parentId?: string;
  transformEditable?: boolean;
  fillColor?: string;
  textColor?: string;
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  fontLatin?: string;
  fontEa?: string;
  cells?: { row: number; column: number; text: string; editable: boolean }[];
  chart?: {
    kind: 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut';
    title?: string;
    categories: string[];
    series: { name: string; values: number[]; color: string }[];
  };
}
export interface OfficeSlide {
  slideId: string;
  elements: OfficeElement[];
  notes?: string;
}

/** Format-specific inspect views returned by the document engines. */
export interface DocxBlock {
  blockId: string;
  type: 'paragraph' | 'table' | 'cell';
  style?: string;
  outlineLevel?: number;
  text?: string;
  table?: string;
  row?: number;
  column?: number;
  /** Merged cells: gridSpan across columns / vMerge rows (restart cell only);
   * continuation rows carry `continuation` and stay at their own coordinates. */
  columnSpan?: number;
  rowSpan?: number;
  continuation?: boolean;
  /** Table block extras: grid column widths and per-row trHeight in twips
   * (dxa); null row height = auto. rowCantSplit is only present when at
   * least one row declares <w:cantSplit/> (PDF export keeps those rows
   * whole across pages). */
  columnWidths?: number[];
  rowHeights?: Array<number | null>;
  rowCantSplit?: boolean[];
  rows?: number;
  columns?: number;
  truncated?: boolean;
  editable?: boolean;
  pageBreakBefore?: boolean;
  runs?: { text: string; format?: NonNullable<DocxBlock['format']> }[];
  /** Hyperlink ranges with scalar offsets into the committed text (same
   * semantics as setRunStyle ranges); the engine only allows http(s)/mailto
   * targets. A paragraph with links is not plain-text editable. */
  links?: Array<{ start: number; count: number; url: string }>;
  /** Inline pictures carried by the paragraph: drawing extent in EMU and the
   * media part name. Image paragraphs are never plain-text editable; the
   * bytes stay in the package (not fetchable as a client resource). */
  images?: Array<{ name: string; widthEmu: number; heightEmu: number; media: string }>;
  /** Resolved list membership: marker is the display string Word would show
   * ("•", "1."), number only for decimal sequences. */
  list?: { kind: 'bullet' | 'decimal'; marker: string; number?: number; level: number };
  format?: {
    align?: 'left' | 'center' | 'right' | 'justify';
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    fontSizePt?: number;
    textColor?: string;
    fontLatin?: string;
    fontEa?: string;
    lineSpacingPercent?: number;
    firstLineChars?: number;
    indentLeftChars?: number;
    spaceBeforePt?: number;
    spaceAfterPt?: number;
  };
}
export interface XlsxSheet {
  sheetId: string;
  name: string;
  rowCount: number;
  columnCount?: number;
  cells: {
    cell: string;
    value: string;
    rawValue?: string;
    /** Stored cell kind: numbers feed numeric statistics; errors count as
     * present but never as numbers. Absent on stale views. */
    kind?: 'number' | 'text' | 'boolean' | 'error' | 'date';
    formula?: string;
    calculation?: '' | 'calculated' | 'deferred';
    format?: XlsxCellFormat;
    truncated?: boolean;
  }[];
  truncated?: boolean;
  editable?: boolean;
  readOnlyReason?: string;
  readOnlyCode?: string;
  mergedCells?: string[];
  frozenRows?: number;
  frozenColumns?: number;
  columnWidths?: Record<string, number>;
  rowHeights?: Record<string, number>;
  /** Rows hidden by an active value filter (or by the source file); the cell
   * data of a hidden row stays readable — hiding never rewrites values. */
  hiddenRows?: number[];
  /** The active value filter read from the sheet's autoFilter; `column` is the
   * absolute 1-based key column. Null when no filter is applied. */
  filter?: { range: string; column: number; values: string[] } | null;
  /** Native charts anchored on this sheet, reported only when present: cached
   * category and series values refresh from the source cells on every write. */
  charts?: Array<{
    anchor: string;
    chartType: 'bar' | 'line' | 'pie';
    title: string;
    categories: { range: string; values: string[] } | null;
    series: Array<{ name: string; range: string; values: string[] }>;
  }>;
  window?: { rowStart: number; columnStart: number; rowCount: number; columnCount: number };
}
export interface XlsxCellFormat {
  wrapText?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSizePt?: number;
  fontName?: string;
  textColor?: string;
  fillColor?: string;
  align?: string;
  vertical?: string;
  border?: string;
  numberFormat?: string;
  numberFormatId?: number;
}
export interface OfficeInspectResult {
  styles?: { id: string; name: string; default?: boolean; format?: DocxBlock['format'] }[];
  /** Header/footer carried by the section: literal text plus whether Word's
   * PAGE field renders; null means no reference of that variant exists.
   * differentFirstPage (<w:titlePg/>) makes page 1 use the first pair;
   * evenAndOddHeaders (settings.xml) makes even-numbered pages use the even
   * pair. */
  decorations?: {
    header: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    footer: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    firstHeader: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    firstFooter: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    evenHeader: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    evenFooter: { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null;
    differentFirstPage: boolean;
    evenAndOddHeaders: boolean;
  };
  pageLayout?: {
    pageSize: string;
    orientation: 'portrait' | 'landscape';
    widthPt: number;
    heightPt: number;
    marginTopPt: number;
    marginBottomPt: number;
    marginLeftPt: number;
    marginRightPt: number;
  };

  kind?: DocumentFormat;
  title?: string;
  summary?: string;
  slides?: OfficeSlide[];
  blocks?: DocxBlock[];
  sheets?: XlsxSheet[];
  pageCount?: number;
  text?: string;
  statistics?: Record<string, number>;
  pageWidthEmu?: number;
  pageHeightEmu?: number;
  theme?: OfficeThemeInfo;
  masterBackground?: string;
  editable?: boolean;
  readOnlyReason?: string;
  readOnlyCode?: string;
  sheetStructureEditable?: boolean;
  sheetStructureReason?: string;
  pages?: PdfPage[];
  partial?: boolean;
  encoding?: 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be';
  characterCount?: number;
  lineCount?: number;
  startCharacter?: number;
  nextCharacter?: number;
  commands?: OfficeCommand[];
  partialCommandGroups?: Record<string, number[]>;
  comparisonBase?: OfficeInspectResult;
  upgraded?: boolean;
  sourceFormat?: string;
}

export interface PdfPage {
  page: number;
  widthPt: number;
  heightPt: number;
  /** Dimensions of the visible crop page after /Rotate; region coordinates use this frame. */
  displayWidthPt?: number;
  displayHeightPt?: number;
  rotation: number;
  viewBox: [number, number, number, number];
  text?: string;
  truncated?: boolean;
  textPositionStatus?: 'available' | 'partial' | 'unavailable';
  textLayer?: {
    source: 'pdftotext-bbox-layout';
    coordinateSpace: 'displayedCropPageTopLeftPt';
    widthPt: number;
    heightPt: number;
    words: {
      index: number;
      flow: number;
      line: number;
      text: string;
      rect: [number, number, number, number];
    }[];
    truncated: boolean;
    omittedWords: number;
  };
  annotations: {
    annotationId: string;
    objectNumber: number;
    type: string;
    text: string;
    rect: [number, number, number, number];
    editable: boolean;
  }[];
}

export interface PdfRegion {
  coordinateSpace: 'displayedCropPageTopLeftPt';
  xMinPt: number;
  yMinPt: number;
  xMaxPt: number;
  yMaxPt: number;
}

export interface OfficeOperationRecord {
  id: string;
  documentId: string;
  kind: string;
  source: 'human' | 'model' | 'host';
  baseVersion: number;
  baseDigest: string;
  resultVersion: number;
  resultDigest: string;
  createdAt: string;
  revertsOperationId?: string;
  reversionDepth?: number;
  revertedByOperationId?: string;
  proposalId?: string;
  proposalSource?: 'human' | 'model';
}
export interface OfficeDocument {
  operationId?: string;
  operation?: OfficeOperationRecord;
  snapshotId?: string;
  snapshot?: boolean;
  savedDigest?: string;
  draftSequence?: number;
  expiresAt?: string;
  generation?: import('../agent/officeGeneration').OfficeGeneration;
  nextPageIndex?: number;
  documentId: string;
  version: number;
  digest: string;
  format?: DocumentFormat;
  result?: {
    operations?: OfficeOperationRecord[];
    referenceKind?: 'draft' | 'saved';
    historical?: boolean;
    currentVersion?: number;
    referenceCoverage?: {
      offset: number;
      complete: boolean;
      nextOffset?: number;
      window?: {
        sheetId: string;
        rowStart: number;
        columnStart: number;
        rowCount: number;
        columnCount: number;
      };
    };
    inspect?: OfficeInspectResult;
    svg?: string;
    themePreview?: { theme?: string; commands?: OfficeCommand[]; sourceVersion: number };
    themePreflight?: {
      theme?: string;
      commands?: OfficeCommand[];
      sourceVersion: number;
      sourceDigest: string;
      totalSlides: number;
      checkedSlides: number;
      safeToApply: boolean;
      issues: {
        slideId: string;
        missingCount: number;
        missingElementIds: string[];
        overflowCount: number;
        overflowElementIds: string[];
        baselineMissingCount: number;
        baselineOverflowCount: number;
        introducedMissingCount: number;
        introducedMissingElementIds: string[];
        introducedOverflowCount: number;
        introducedOverflowElementIds: string[];
        worsenedOverflowCount: number;
        worsenedOverflowElementIds: string[];
        unsupportedVisualCount: number;
        unsupportedVisuals: string[];
      }[];
    };
    preview?: {
      attachmentId: string;
      mediaType: 'image/svg+xml' | 'application/pdf';
      sizeBytes: number;
      digest: string;
    };
    pdfBase64?: string;
    pdfBytes?: Uint8Array;
    certificate?: { f1: string; f2: string; f3: string };
    allocatedIds?: Record<string, string>;
    /** Batch export manifest (exportbatch only): one honest row per file. */
    batch?: OfficeExportBatch;
  };
  attachmentId?: string;
  name?: string;
  proposalId?: string;
  proposalDigest?: string;
  /** PDF export receipt extras: honest degradation report from the renderer —
   * fonts missing on this host (substituted), usable replacement candidates
   * (availableFonts, host-verified), and media it skipped (unsupported). */
  pdf?: OfficeExportPdfResult;
}

export interface OfficeExportPdfResult {
  pageCount: number;
  substitutedFonts: string[];
  availableFonts?: string[];
  unsupported?: string[];
  /** D-05: the export options as applied by the renderer. Absent when the
   *  export carried none — the section's own geometry and every page went in. */
  pdfOptions?: OfficePdfExportEcho;
}

/** D-05 选范围和页面设置: per-format export options. Word selects laid-out
 *  pages, spreadsheets select sheets by id (workbook order preserved),
 *  presentations select visible slide positions; orientation and margins
 *  belong to Word/Excel only — slide geometry is the deck's own. */
export interface OfficePdfExportOptions {
  pageRange?: { from: number; to: number };
  sheetIds?: string[];
  orientation?: 'portrait' | 'landscape';
  margins?: { top: number; right: number; bottom: number; left: number };
}

/** The receipt's echo of the options as applied: margins in points, the page
 *  range with the renderer's own honest total. */
export interface OfficePdfExportEcho {
  pageRange?: { from: number; to: number; total: number };
  sheetIds?: string[];
  orientation?: 'portrait' | 'landscape';
  marginsPt?: { top: number; right: number; bottom: number; left: number };
}

/** One per-file outcome inside an exportbatch manifest (E-06). A failed file
 *  never fails the batch: it is listed with its sanitized reason so the user
 *  can act on exactly the files that did not come down. */
export interface OfficeExportBatchItem {
  documentId: string;
  targetVersion?: number;
  targetFormat?: 'pdf';
  status: 'ok' | 'failed';
  version?: number;
  digest?: string;
  file?: string;
  attachmentId?: string;
  sizeBytes?: number;
  code?: string;
  message?: string;
}
export interface OfficeExportBatch {
  kind: 'office-export-batch';
  requested: number;
  exported: number;
  failed: number;
  items: OfficeExportBatchItem[];
}

export interface OfficeProposalSummary {
  draftSnapshot?: {
    snapshotId: string;
    draftSequence: number;
    digest: string;
    savedDigest: string;
  };
  proposalId: string;
  baseVersion: number;
  proposalDigest: string;
  status: 'pending' | 'committed' | 'partially_committed' | 'rejected';
  candidate?: OfficeInspectResult;
  reviewScopes?: OfficeReviewScope[];
}

/** Visual standard advertised by the native kernel's capabilities view:
 * semantic palette slots, a 12-slot scheme, font pair and effects. It does not
 * represent a presentation template, layout system or shape language. */
export interface OfficeThemeInfo {
  label: string;
  ink: string;
  accent: string;
  paper: string;
  soft: string;
  muted: string;
  fonts?: { majorLatin: string; majorEa: string; minorLatin: string; minorEa: string };
  effects?: { coverGradient?: [string, string]; shadow?: boolean };
}
export interface OfficeCapabilities {
  themes?: Record<string, OfficeThemeInfo>;
  layouts?: string[];
  guides?: Record<string, string[]>;
  formatCapabilities?: {
    format: string;
    editable: boolean;
    composable?: boolean;
    creatable?: boolean;
    commands?: string[];
    summary?: string;
  }[];
}

export async function fetchOfficeCapabilities(): Promise<OfficeCapabilities> {
  const view = await invokeOffice('capabilities', {});
  const payload = (view.result ?? {}) as OfficeCapabilities & { inspect?: OfficeCapabilities };
  return payload.inspect ? { ...payload, ...payload.inspect } : payload;
}

export type OfficeOperation =
  | 'capabilities'
  | 'create'
  | 'open'
  | 'inspect'
  | 'readreference'
  | 'snapshot'
  | 'render'
  | 'transact'
  | 'compose'
  | 'startgeneration'
  | 'updateoutline'
  | 'generatepage'
  | 'propose'
  | 'confirm'
  | 'reject'
  | 'undo'
  | 'export'
  | 'exportbatch'
  | 'listproposals'
  | 'listoperations'
  | 'getoperation'
  | 'restoreversion';

const OFFICE_PLUGIN_INSTALLATION = 'deployment:keeco.office.office';

export type OfficeCommand = { type: string; [key: string]: unknown };
export interface OfficeSelection {
  documentId: string;
  version: number;
  digest: string;
  format: DocumentFormat;
  name: string;
  attachmentId?: string;
  slideId?: string;
  elementId?: string;
  blockId?: string;
  sheetId?: string;
  cell?: string;
  range?: string;
  startCharacter?: number;
  endCharacter?: number;
  page?: number;
  region?: PdfRegion;
  annotationId?: string;
  label: string;
}

export type OfficeReviewScope = Pick<
  OfficeSelection,
  | 'documentId'
  | 'version'
  | 'digest'
  | 'format'
  | 'slideId'
  | 'elementId'
  | 'blockId'
  | 'sheetId'
  | 'cell'
  | 'range'
  | 'startCharacter'
  | 'endCharacter'
  | 'page'
  | 'region'
  | 'annotationId'
> & { reviewAnnotations?: { id: string; updatedAt: string }[] };

/** A user-authored collaboration instruction bound to one immutable Office
 * selection. It is review metadata, never document content or authorization. */
export interface OfficeModificationAnnotation {
  id: string;
  selection: OfficeSelection;
  text: string;
  status: 'open' | 'resolved';
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

const officeSelectionFields = [
  'documentId',
  'version',
  'digest',
  'format',
  'slideId',
  'elementId',
  'blockId',
  'sheetId',
  'cell',
  'range',
  'startCharacter',
  'endCharacter',
  'page',
  'region',
  'annotationId'
] as const satisfies readonly (keyof OfficeSelection)[];

function sameOfficeRegion(left?: PdfRegion, right?: PdfRegion): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.coordinateSpace === right.coordinateSpace &&
      left.xMinPt === right.xMinPt &&
      left.yMinPt === right.yMinPt &&
      left.xMaxPt === right.xMaxPt &&
      left.yMaxPt === right.yMaxPt)
  );
}

export function sameOfficeSelection(left: OfficeReviewScope, right: OfficeReviewScope): boolean {
  return officeSelectionFields.every((field) =>
    field === 'region' ? sameOfficeRegion(left.region, right.region) : left[field] === right[field]
  );
}

export function sameOfficeSelectionLocation(
  left: OfficeReviewScope,
  right: OfficeReviewScope
): boolean {
  return officeSelectionFields
    .filter((field) => field !== 'version' && field !== 'digest')
    .every((field) =>
      field === 'region'
        ? sameOfficeRegion(left.region, right.region)
        : left[field] === right[field]
    );
}

export async function invokeOffice(
  operation: OfficeOperation,
  input: Record<string, unknown>,
  requestKey?: string
): Promise<OfficeDocument> {
  const installation = encodeURIComponent(OFFICE_PLUGIN_INSTALLATION);
  const tool = encodeURIComponent(operation);
  const view = await apiRequest<OfficeDocument>(
    `/api/self/v1/plugins/${installation}/tools/${tool}`,
    {
      method: 'POST',
      body: { input },
      headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined
    }
  );
  if (operation === 'render' && view.result?.preview) {
    const preview = view.result.preview;
    if (
      !preview.attachmentId ||
      !['image/svg+xml', 'application/pdf'].includes(preview.mediaType) ||
      !/^[a-f0-9]{64}$/.test(preview.digest) ||
      !Number.isSafeInteger(preview.sizeBytes) ||
      preview.sizeBytes < 1 ||
      preview.sizeBytes > 20 * 1024 * 1024
    ) {
      throw new Error('文档预览引用无效');
    }
    const response = await apiResponse('/api/self/v1/agent-attachments/download', {
      method: 'GET',
      query: { attachmentId: preview.attachmentId }
    });
    if (!response.ok) throw await apiErrorFromResponse(response);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== preview.sizeBytes) {
      throw new Error('文档预览数据不完整');
    }
    const actualDigest = await sha256Hex(bytes);
    if (actualDigest !== preview.digest) throw new Error('文档预览校验失败');
    return {
      ...view,
      result: {
        ...view.result,
        ...(preview.mediaType === 'image/svg+xml'
          ? { svg: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
          : { pdfBytes: bytes })
      }
    };
  }
  // Format engines may return their inspect view directly, whereas the PPT
  // kernel wraps it. Present one typed shape to all editor consumers.
  const result = view.result as (OfficeDocument['result'] & OfficeInspectResult) | undefined;
  if (result?.kind && !result.inspect) return { ...view, result: { ...result, inspect: result } };
  return view;
}

export async function listOfficeProposals(documentId: string): Promise<OfficeProposalSummary[]> {
  const view = await invokeOffice('listproposals', { documentId });
  const proposals = (view as unknown as { proposals?: OfficeProposalSummary[] }).proposals;
  return Array.isArray(proposals)
    ? proposals.map((proposal) => {
        const candidate = proposal.candidate as
          | (OfficeInspectResult & {
              inspect?: OfficeInspectResult;
              reviewScopes?: OfficeReviewScope[];
            })
          | undefined;
        const reviewScopes = proposal.reviewScopes ?? candidate?.reviewScopes;
        return {
          ...proposal,
          candidate: candidate?.inspect ?? candidate,
          ...(reviewScopes?.length ? { reviewScopes } : {})
        };
      })
    : [];
}

export async function downloadOfficeAttachment(id: string, name: string): Promise<void> {
  return downloadAgentAttachment(id, name);
}
