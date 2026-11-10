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
  /** Layout name stored on this slide. */
  layout?: string;
}

/** Format-specific inspect views returned by the document engines. */
export interface DocxBlock {
  /** Native text regions before/between/after immutable pictures. */
  textSegments?: string[];
  blockId: string;
  list?: { label: string; level: number; format: string };
  type: 'paragraph' | 'table' | 'cell';
  style?: string;
  outlineLevel?: number;
  text?: string;
  table?: string;
  row?: number;
  column?: number;
  rows?: number;
  columns?: number;
  parentTable?: string;
  gridWidthsPt?: number[];
  widthPt?: number;
  layoutWarnings?: string[];
  cells?: {
    row: number;
    column: number;
    rowSpan: number;
    columnSpan: number;
    children: { type: 'paragraph' | 'table'; blockId: string }[];
    mergedInto?: { row: number; column: number };
    background?: string;
    verticalAlign?: 'top' | 'middle' | 'bottom';
  }[];
  truncated?: boolean;
  editable?: boolean;
  hasHyperlinks?: boolean;
  pageBreakBefore?: boolean;
  /** Inherited paragraph character defaults, excluding the first run's direct style. */
  textBaseFormat?: NonNullable<DocxBlock['format']>;
  runs?: { text: string; link?: string; format?: NonNullable<DocxBlock['format']> }[];
  images?: {
    imageId: string;
    imageIndex?: number;
    editable?: boolean;
    textOffset: number;
    alt: string;
    widthPt?: number;
    heightPt?: number;
    placement: 'inline' | 'floating';
    previewable: boolean;
    reason?: 'external' | 'unsupported' | 'missing';
  }[];
  format?: {
    align?: 'left' | 'center' | 'right' | 'justify';
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    highlight?: string;
    verticalAlign?: 'baseline' | 'superscript' | 'subscript';
    fontSizePt?: number;
    textColor?: string;
    fontLatin?: string;
    fontEa?: string;
    lineSpacingPercent?: number;
    firstLineChars?: number;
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
    displayValue?: string;
    rawValue?: string;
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
  /** Slide layout names stored in this presentation, in file order. */
  layouts?: string[];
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
  annotationEditable?: boolean;
  pageRotationEditable?: boolean;
  pageStructureEditable?: boolean;
  createdPdfNotes?: { clientRef: string; annotationId: string }[];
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

export interface OfficeDocument {
  generation?: import('../agent/officeGeneration').OfficeGeneration;
  nextPageIndex?: number;
  documentId: string;
  version: number;
  digest: string;
  format?: DocumentFormat;
  result?: {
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
      mediaType: 'image/svg+xml' | 'application/pdf' | 'image/png' | 'image/jpeg';
      sizeBytes: number;
      digest: string;
    };
    pdfBase64?: string;
    pdfBytes?: Uint8Array;
    imageBytes?: Uint8Array;
    imageMediaType?: 'image/png' | 'image/jpeg';
    certificate?: { f1: string; f2: string; f3: string };
    allocatedIds?: Record<string, string>;
  };
  attachmentId?: string;
  name?: string;
  proposalId?: string;
  proposalDigest?: string;
}

export interface OfficeProposalSummary {
  proposalId: string;
  baseVersion: number;
  proposalDigest: string;
  status: 'pending' | 'committed' | 'partially_committed' | 'rejected';
  candidate?: OfficeInspectResult | undefined;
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
    mediaType?: string;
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
  | 'listproposals'
  | 'listtemplates'
  | 'listthemes'
  | 'savetemplate'
  | 'confirmtemplate'
  | 'revoketemplate'
  | 'previewtemplate'
  | 'getdefaults'
  | 'setdefaults'
  | 'listbrands'
  | 'savebrand';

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
 * selection or a contiguous group of Word selections. It is review metadata, never document content or authorization. */
export interface OfficeModificationAnnotation {
  id: string;
  selection: OfficeSelection;
  selections?: OfficeSelection[];
  text: string;
  status: 'open' | 'resolved';
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

export type OfficeAnnotationSaveResult =
  OfficeModificationAnnotation | undefined | Promise<OfficeModificationAnnotation | undefined>;

export const officeAnnotationSelections = (
  annotation: Pick<OfficeModificationAnnotation, 'selection' | 'selections'>
): OfficeSelection[] => annotation.selections ?? [annotation.selection];

export function sameOfficeSelections(
  left: readonly OfficeSelection[],
  right: readonly OfficeSelection[],
  locationOnly = false
) {
  const same = locationOnly ? sameOfficeSelectionLocation : sameOfficeSelection;
  return (
    left.length === right.length && left.every((selection, index) => same(selection, right[index]!))
  );
}

export function officeAnnotationMatches(
  annotation: OfficeModificationAnnotation,
  selection: OfficeSelection
) {
  return officeAnnotationSelections(annotation).some((target) =>
    sameOfficeSelection(target, selection)
  );
}

/** The document owner prepares the authoritative ID; normal collaboration CAS persists it. */
export async function prepareOfficeAnnotation(
  selection: OfficeSelection,
  text: string,
  selections?: OfficeSelection[]
) {
  return apiRequest<OfficeModificationAnnotation>(
    `/api/v1/documents/${encodeURIComponent(selection.documentId)}/collaboration/annotation-drafts`,
    {
      method: 'POST',
      body: { selection, text, ...(selections && selections.length > 1 ? { selections } : {}) }
    }
  );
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
  requestKey?: string,
  signal?: AbortSignal
): Promise<OfficeDocument> {
  const installation = encodeURIComponent(OFFICE_PLUGIN_INSTALLATION);
  const tool = encodeURIComponent(operation);
  const view = await apiRequest<OfficeDocument>(
    `/api/self/v1/plugins/${installation}/tools/${tool}`,
    {
      method: 'POST',
      body: { input },
      headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
      signal
    }
  );
  if (operation === 'render') return loadOfficeRenderPreview(view, signal);
  // Format engines may return their inspect view directly, whereas the PPT
  // kernel wraps it. Present one typed shape to all editor consumers.
  const result = view.result as (OfficeDocument['result'] & OfficeInspectResult) | undefined;
  if (result?.kind && !result.inspect) return { ...view, result: { ...result, inspect: result } };
  return view;
}

export async function loadOfficeRenderPreview(
  view: OfficeDocument,
  signal?: AbortSignal
): Promise<OfficeDocument> {
  if (view.result?.preview) {
    const preview = view.result.preview;
    if (
      !preview.attachmentId ||
      !['image/svg+xml', 'application/pdf', 'image/png', 'image/jpeg'].includes(
        preview.mediaType
      ) ||
      !/^[a-f0-9]{64}$/.test(preview.digest) ||
      !Number.isSafeInteger(preview.sizeBytes) ||
      preview.sizeBytes < 1
    ) {
      throw new Error('文档预览引用无效');
    }
    const response = await apiResponse('/api/self/v1/agent-attachments/download', {
      method: 'GET',
      query: { attachmentId: preview.attachmentId },
      signal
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
          : preview.mediaType === 'application/pdf'
            ? { pdfBytes: bytes }
            : { imageBytes: bytes, imageMediaType: preview.mediaType })
      }
    };
  }
  const result = view.result as (OfficeDocument['result'] & OfficeInspectResult) | undefined;
  return result?.kind && !result.inspect
    ? { ...view, result: { ...result, inspect: result } }
    : view;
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
