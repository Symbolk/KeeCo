export const PROTOCOL_VERSION = 'office.commands.v1';
export const KERNEL_VERSION = 'keeco.pptx-kernel.0.2.0';

export const OFFICE_ERROR_CODES = [
  'packageInvalid',
  'packageRejected',
  'operationInvalid',
  'operationUnsupported',
  'versionConflict',
  'proposalStale',
  'targetMissing',
  'textPreconditionFailed',
  'unsupportedFeature',
  'missingFont',
  'fidelityViolation',
  'permissionDenied',
  'idempotencyConflict',
  'alreadyCommitted'
] as const;

export type OfficeErrorCode = (typeof OFFICE_ERROR_CODES)[number];

export class OfficeError extends Error {
  readonly code: OfficeErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: OfficeErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'OfficeError';
    this.code = code;
    this.details = details;
  }
}

export const CHECK_RESULTS = ['pass', 'fail', 'notRun', 'blocked', 'notApplicable'] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

export const FIDELITY_STATUSES = ['certified', 'preserved', 'draft', 'blocked'] as const;
export type FidelityStatus = (typeof FIDELITY_STATUSES)[number];

export const FEATURE_STATES = ['editableVerified', 'preserveOnly', 'readOnly', 'rejected'] as const;
export type FeatureState = (typeof FEATURE_STATES)[number];

export type FeatureCapability = {
  read: FeatureState;
  edit: FeatureState;
  render: FeatureState;
  export: FeatureState;
};

export type StylePolicy = 'inheritRangeStart' | 'inheritTarget' | 'explicit';

/** Resolve one exact occurrence inside a named object; never guess an offset. */
export interface ReplaceTextCommand {
  type: 'replaceText';
  elementId: string;
  paragraphId?: string | undefined;
  expectedText: string;
  text: string;
}

/** Exact, non-overlapping replacements in one slide, one object or the deck.
 * Match count and source revision are checked before any saved mutation. */
export interface ReplaceAllTextCommand {
  type: 'replaceAllText';
  find: string;
  replacement: string;
  expectedMatches: number;
  slideId?: string;
  elementId?: string;
}

export interface ReplaceTextRangeCommand {
  type: 'replaceTextRange';
  elementId: string;
  paragraphId?: string | undefined;
  range: { startScalar: number; endScalar: number };
  expectedText: string;
  text: string;
  stylePolicy: StylePolicy;
}

export interface SetTextBodyCommand {
  type: 'setTextBody';
  elementId: string;
  /** Reuse the template paragraph/run formatting while replacing content. */
  stylePolicy?: 'inheritFirstRun' | undefined;
  paragraphs: Array<{
    runs: Array<{ text: string; lang?: string; fontSizeHundredths?: number }>;
  }>;
}

export interface SetNotesCommand {
  type: 'setNotes';
  slideId: string;
  text: string;
}

export interface InsertSlideCommand {
  type: 'insertSlide';
  afterSlideId?: string | undefined;
  clientRef: string;
  title?: string;
  theme?: import('./templates.js').DeckTheme;
  layout?: import('./templates.js').SlideLayout;
  bullets?: string[];
}

/** Duplicate a real slide instead of rebuilding it from a generic skeleton.
 * The slide XML, layout/master relationship and visual dependencies are kept,
 * so uploaded template geometry and styling remain the source of truth. */
export interface DuplicateSlideCommand {
  type: 'duplicateSlide';
  sourceSlideId: string;
  titleElementId?: string | undefined;
  bodyElementId?: string | undefined;
  afterSlideId?: string | undefined;
  clientRef: string;
}

export interface MoveSlideCommand {
  type: 'moveSlide';
  slideId: string;
  afterSlideId?: string | undefined;
}

export interface DeleteSlideCommand {
  type: 'deleteSlide';
  slideId: string;
}

export interface InsertImageCommand {
  type: 'insertImage';
  slideId: string;
  clientRef: string;
  /** Owner-authorized platform asset id; image bytes never travel in commands. */
  assetId: string;
  name?: string;
  xEmu?: number;
  yEmu?: number;
  cxEmu?: number;
  cyEmu?: number;
}

export const OFFICE_CHART_KINDS = ['column', 'bar', 'line', 'area', 'pie', 'doughnut'] as const;
export type OfficeChartKind = (typeof OFFICE_CHART_KINDS)[number];
export interface OfficeChartSeries {
  name: string;
  values: number[];
}

export interface InsertChartCommand {
  type: 'insertChart';
  slideId: string;
  clientRef: string;
  chartType: OfficeChartKind;
  title?: string;
  categories: string[];
  series: OfficeChartSeries[];
  xEmu: number;
  yEmu: number;
  cxEmu: number;
  cyEmu: number;
}

export interface SetChartDataCommand {
  type: 'setChartData';
  elementId: string;
  chartType: OfficeChartKind;
  title?: string;
  categories: string[];
  series: OfficeChartSeries[];
}

export interface SetTransformCommand {
  type: 'setTransform';
  elementId: string;
  xEmu: number;
  yEmu: number;
  cxEmu: number;
  cyEmu: number;
}

export interface SetTableCellCommand {
  type: 'setTableCell';
  elementId: string;
  row: number;
  column: number;
  text: string;
}

export interface SetElementStyleCommand {
  type: 'setElementStyle';
  elementId: string;
  fillColor?: string;
  textColor?: string;
  /** Points, not CSS pixels. */
  fontSizePt?: number | undefined;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  /** Latin typeface for ASCII runs, e.g. "Arial"; ≤64 chars. */
  fontLatin?: string;
  /** East-Asian typeface for CJK runs, e.g. "微软雅黑"; ≤64 chars. */
  fontEa?: string;
}

export interface SetParagraphPropsCommand {
  type: 'setParagraphProps';
  elementId: string;
  paragraphId?: string | undefined;
  align?: 'left' | 'center' | 'right' | 'justify';
  /** 10–1000 percent of a normal line. */
  lineSpacingPercent?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  /** Outline level 0–8; drives list indent depth. */
  indentLevel?: number;
  bullet?: 'none' | 'char' | 'number';
  /** Required single character when bullet === "char". */
  bulletChar?: string;
}

export interface InsertTableCommand {
  type: 'insertTable';
  slideId: string;
  clientRef: string;
  rows: number;
  columns: number;
  xEmu: number;
  yEmu: number;
  cxEmu: number;
  cyEmu: number;
}

export interface ApplyThemeCommand {
  type: 'applyTheme';
  theme: import('./templates.js').DeckTheme;
}

export interface SetThemeColorsCommand {
  type: 'setThemeColors';
  /** Semantic slots plus extended accents; omitted slots keep the current value. */
  colors: {
    ink?: string;
    accent?: string;
    paper?: string;
    soft?: string;
    muted?: string;
    accent3?: string;
    accent4?: string;
    accent5?: string;
    accent6?: string;
  };
}

export interface SetThemeFontsCommand {
  type: 'setThemeFonts';
  majorLatin?: string;
  majorEa?: string;
  minorLatin?: string;
  minorEa?: string;
}

export interface SetMasterBackgroundCommand {
  type: 'setMasterBackground';
  /** "#rrggbb", "transparent", or "inherit" to restore the theme default. */
  color: string;
}

export interface InsertTextBoxCommand {
  type: 'insertTextBox';
  slideId: string;
  clientRef: string;
  text: string;
  xEmu: number;
  yEmu: number;
  cxEmu: number;
  cyEmu: number;
}

export interface DeleteElementCommand {
  type: 'deleteElement';
  elementId: string;
}

export type DocumentCommand =
  | ReplaceTextCommand
  | ReplaceAllTextCommand
  | ReplaceTextRangeCommand
  | SetTextBodyCommand
  | SetNotesCommand
  | InsertSlideCommand
  | DuplicateSlideCommand
  | MoveSlideCommand
  | DeleteSlideCommand
  | InsertImageCommand
  | InsertChartCommand
  | SetChartDataCommand
  | SetTransformCommand
  | SetTableCellCommand
  | SetElementStyleCommand
  | SetParagraphPropsCommand
  | InsertTableCommand
  | ApplyThemeCommand
  | SetThemeColorsCommand
  | SetThemeFontsCommand
  | SetMasterBackgroundCommand
  | InsertTextBoxCommand
  | DeleteElementCommand;

export const COMMAND_REGISTRY: Record<
  DocumentCommand['type'],
  { edit: boolean; description: string }
> = {
  replaceText: {
    edit: true,
    description:
      'Replace exactly one occurrence of expectedText inside elementId and optional paragraphId, preserving rich formatting. expectedText must be the current non-empty text. An empty text box is written with setTextBody. Missing or ambiguous text is rejected without writing.'
  },
  replaceAllText: {
    edit: true,
    description:
      'Replace 1–100 exact non-overlapping occurrences across editable slide text, optionally within slideId or elementId. Requires the observed source version/digest and expectedMatches; preserves unaffected runs and rejects unsafe matches atomically.'
  },
  replaceTextRange: {
    edit: true,
    description: 'Replace a Unicode-scalar text range.'
  },
  setTextBody: {
    edit: true,
    description:
      'Replace every paragraph in a text body. Fields: elementId, paragraphs:[{runs:[{text}]}], optional stylePolicy. Do not include expectedText. Use this to fill an empty text box.'
  },
  setNotes: { edit: true, description: 'Set native slide notes.' },
  insertSlide: {
    edit: true,
    description:
      'Insert a themed slide after an optional slideId. Fields: clientRef (required), title, afterSlideId, theme, layout, bullets. Capacities: cover 3, hero 4, agenda 6, bullets 6, columns 6, comparison 6, steps 4, timeline 5, metrics 4, matrix 4, dashboard 6, section 1, quote 1, table 5, end 1. A longer bullets list is stored as consecutive slides of that layout, in order.'
  },
  duplicateSlide: {
    edit: true,
    description:
      'Duplicate an existing slide with its uploaded-template design intact. Fields: sourceSlideId, clientRef, optional afterSlideId/titleElementId/bodyElementId. The returned aliases clientRef:title and clientRef:body target the chosen source text objects (or safe heuristics when omitted).'
  },
  moveSlide: { edit: true, description: 'Reorder a slide.' },
  deleteSlide: {
    edit: true,
    description: 'Delete a slide and keep referenced media.'
  },
  insertImage: {
    edit: true,
    description:
      'Insert a PNG/JPEG from an owner-authorized platform assetId. Fields: slideId, clientRef, assetId, optional name and xEmu/yEmu/cxEmu/cyEmu. Never send image bytes in tool JSON.'
  },
  insertChart: {
    edit: true,
    description:
      'Insert a native editable chart. Fields: slideId, clientRef, chartType (column/bar/line/area/pie/doughnut), optional title, categories (1-12), series (1-6), and EMU geometry.'
  },
  setChartData: {
    edit: true,
    description:
      'Update the selected native chart type, title, categories and series while preserving its slide geometry.'
  },
  setTransform: { edit: true, description: 'Set element geometry in EMU.' },
  setTableCell: { edit: true, description: 'Set one native table cell.' },
  setElementStyle: {
    edit: true,
    description:
      'Change explicit shape fill and text style without replacing its text or geometry. Fields: fillColor, textColor, fontSizePt, bold, italic, underline, align, fontLatin, fontEa.'
  },
  setParagraphProps: {
    edit: true,
    description:
      'Format one paragraph: align, lineSpacingPercent, spaceBeforePt/spaceAfterPt, indentLevel, bullet (none/char/number, bulletChar for char bullets). Text content is unchanged.'
  },
  insertTable: {
    edit: true,
    description:
      'Insert a native editable table. Fields: slideId, clientRef, rows (1-20), columns (1-10), xEmu/yEmu/cxEmu/cyEmu. Fill cells afterwards with setTableCell.'
  },
  applyTheme: {
    edit: true,
    description:
      'Apply a full enterprise theme (12-slot color scheme, major/minor font pair, gradient/shadow effects) while preserving slide content, object identities and geometry. Slides reference theme slots, so colors re-skin semantically; explicit custom colors and fonts are retained.'
  },
  setThemeColors: {
    edit: true,
    description:
      'Override theme brand colors deck-wide: semantic slots ink/accent/paper/soft/muted plus accent3-accent6 as #rrggbb. Omitted slots keep the current theme. Slides reference theme slots, so every themed shape, table and background follows; explicit custom colors are retained.'
  },
  setThemeFonts: {
    edit: true,
    description:
      'Override the theme font pair deck-wide: majorLatin/majorEa (headings) and minorLatin/minorEa (body). Omitted typefaces keep the current theme. Explicit per-run fonts are retained.'
  },
  setMasterBackground: {
    edit: true,
    description:
      "Set the slide master background: '#rrggbb', 'transparent', or 'inherit' to restore the theme default. Slides without their own background follow the master."
  },
  insertTextBox: {
    edit: true,
    description: 'Insert an editable native text box at EMU coordinates.'
  },
  deleteElement: {
    edit: true,
    description:
      'Remove one ungrouped shape, picture, table or chart; reject linked/animated targets.'
  }
};

export interface CommandBatch {
  protocolVersion: typeof PROTOCOL_VERSION;
  documentId: string;
  branchId: string;
  baseVersion: string;
  commandId: string;
  commands: DocumentCommand[];
}

export interface ResourceSet {
  objects: string[];
  parts: string[];
}

export interface ImpactReport {
  readSet: ResourceSet;
  writeSet: ResourceSet;
  impactSet: ResourceSet;
}

export interface CommandReceipt {
  commandId: string;
  requestDigest: string;
  version: string;
  parentVersion: string;
  outputDigest: string;
  inverse: DocumentCommand[];
  impact: ImpactReport;
  allocatedIds: Record<string, string>;
}

export interface FidelityCertificate {
  protocolVersion: 'office.fidelity.v1';
  status: FidelityStatus;
  documentId: string;
  branchId: string;
  version: string;
  sourceDigest: string;
  outputDigest: string;
  kernelVersion: string;
  f0: CheckResult;
  f1: CheckResult;
  f2: CheckResult;
  f3: CheckResult;
  unsupportedFeatures: string[];
  notes: string[];
}

export function fidelityStatus(
  f0: CheckResult,
  f1: CheckResult,
  f2: CheckResult,
  f3: CheckResult
): FidelityStatus {
  if ([f0, f1, f2].some((item) => item === 'fail' || item === 'blocked')) {
    return 'blocked';
  }
  if (f0 === 'pass' && f1 === 'pass' && f2 === 'pass' && f3 === 'pass') {
    return 'certified';
  }
  if (f0 === 'pass' || f1 === 'pass' || f2 === 'pass') {
    return 'preserved';
  }
  return 'draft';
}

export const G0_CAPABILITIES: Record<string, FeatureCapability> = {
  richText: {
    read: 'editableVerified',
    edit: 'editableVerified',
    render: 'editableVerified',
    export: 'editableVerified'
  },
  image: {
    read: 'preserveOnly',
    edit: 'editableVerified',
    render: 'editableVerified',
    export: 'editableVerified'
  },
  table: {
    read: 'editableVerified',
    edit: 'editableVerified',
    render: 'editableVerified',
    export: 'editableVerified'
  },
  chart: {
    read: 'editableVerified',
    edit: 'editableVerified',
    render: 'editableVerified',
    export: 'editableVerified'
  },
  master: {
    read: 'preserveOnly',
    edit: 'rejected',
    render: 'editableVerified',
    export: 'preserveOnly'
  },
  unknown: {
    read: 'preserveOnly',
    edit: 'rejected',
    render: 'readOnly',
    export: 'preserveOnly'
  }
};
