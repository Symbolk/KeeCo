import { createHash } from 'node:crypto';
import { invalidRequest, OfficeArgumentError } from './errors.js';
import { sessionDocumentReferenceSchema, type SessionDocumentReference } from '@keeco/contracts';
import type { PdfExportOptions } from './pdf-options.js';

/**
 * Office tool arguments (P14-5b), ported from runtime/service.go Arguments.
 * The body contains document controls only: no tenantId, actorId, URL,
 * filesystem path, credentials or base64 file fields — authority comes from
 * the authenticated invocation context, never from tool input.
 */

export const OPERATIONS = [
  'capabilities',
  'compose',
  'confirm',
  'create',
  'export',
  'exportbatch',
  'generatepage',
  'inspect',
  'listproposals',
  'listoperations',
  'getoperation',
  'restoreversion',
  'open',
  'propose',
  'reject',
  'render',
  'readreference',
  'snapshot',
  'startgeneration',
  'transact',
  'undo',
  'updateoutline'
] as const;

export type Operation = (typeof OPERATIONS)[number];

/** Legacy IsMutation: read-only operations run without an idempotency key. */
export function isMutation(operation: Operation): boolean {
  return (
    operation !== 'capabilities' &&
    operation !== 'inspect' &&
    operation !== 'render' &&
    operation !== 'readreference' &&
    operation !== 'listoperations' &&
    operation !== 'getoperation' &&
    operation !== 'listproposals'
  );
}

/** Legacy per-operation allowed field set; unknown or authority-like fields are hard errors. */
const ALLOWED_FIELDS: Record<Operation, string> = {
  capabilities: '',
  create: 'title theme format plan',
  open: 'attachmentId',
  inspect:
    'documentId target baseVersion baseDigest targetVersion offset contentOffset sourceOffset sourceSearch textSearch formulaDependencies snapshotId',
  render: 'documentId slideId theme commands preflight baseVersion baseDigest',
  listproposals: 'documentId',
  listoperations: 'documentId beforeVersion',
  getoperation: 'documentId operationId requestKey',
  restoreversion: 'documentId baseVersion baseDigest targetVersion',
  readreference: 'documentId reference offset',
  transact: 'documentId baseVersion baseDigest commands',
  propose: 'documentId baseVersion baseDigest commands snapshotId',
  snapshot: 'documentId baseVersion baseDigest commands draftSequence',
  compose: 'documentId baseVersion baseDigest plan',
  export: 'documentId baseVersion baseDigest targetVersion targetFormat options',
  exportbatch: 'items',
  undo: 'documentId baseVersion baseDigest operationId targetVersion',
  startgeneration: 'documentId outline',
  generatepage: 'documentId generationId pageIndex plan',
  updateoutline: 'documentId outline',
  confirm:
    'documentId baseVersion baseDigest proposalId proposalDigest acceptedPatchIndexes acceptedCommandIndexes snapshotId draftSequence',
  reject: 'documentId baseVersion baseDigest proposalId proposalDigest'
};

const THEME_COMMANDS = new Set([
  'applyTheme',
  'setThemeFonts',
  'setThemeColors',
  'setMasterBackground'
]);

/** One pinned file request inside a batch export (E-06). */
export interface ExportBatchItem {
  documentId: string;
  /** Anti-stale pin: must equal the document's current version at dispatch.
   *  A stale pin fails this item honestly (version_conflict manifest entry);
   *  omitted exports the current revision. */
  targetVersion?: number;
  /** 'pdf' lays the file out honestly; omitted keeps the native format. */
  targetFormat?: 'pdf';
}

export interface OfficeArguments {
  requestKey?: string;
  operationId?: string;
  beforeVersion?: number;
  reference?: SessionDocumentReference;
  outline?: unknown;
  generationId?: string;
  pageIndex?: number;
  targetVersion?: number;
  /** Export destination; 'pdf' lays out a Word document honestly (FLOW-AT-10). */
  targetFormat?: string;
  /** Batch export list (E-06): 1–20 pinned per-file requests, no authority fields. */
  items?: ExportBatchItem[];
  /** PDF export settings (D-05): page/sheet selection and page setup overrides.
   *  Structurally validated here; format applicability at the service. */
  options?: PdfExportOptions;
  documentId?: string;
  attachmentId?: string;
  format?: string;
  title?: string;
  theme?: string;
  preflight?: boolean;
  baseVersion?: number;
  baseDigest?: string;
  commands?: string;
  plan?: string;
  proposalId?: string;
  proposalDigest?: string;
  acceptedPatchIndexes?: number[];
  acceptedCommandIndexes?: number[];
  slideId?: string;
  target?: Record<string, unknown>;
  offset?: number;
  contentOffset?: number;
  sourceOffset?: number;
  sourceSearch?: string;
  textSearch?: string;
  formulaDependencies?: boolean;
  snapshotId?: string;
  draftSequence?: number;
}

export interface ParsedInvocation {
  operation: Operation;
  args: OfficeArguments;
  /** Raw canonical-able JSON object of the body. */
  fields: Map<string, unknown>;
  partialConfirm: boolean;
  sourcePartialConfirm: boolean;
  commandPartialConfirm: boolean;
  hasThemeCommand: boolean;
  hasReplaceAllCommand: boolean;
  /** Render preview mode flag (theme or commands preview). */
  previewRender: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseInvocation(operation: string, body: string): ParsedInvocation {
  const typedOperation = operation as ParsedInvocation['operation'];
  if (!(OPERATIONS as readonly string[]).includes(operation)) throw invalidRequest();
  if (body.length === 0 || Buffer.byteLength(body, 'utf8') > 1_000_000) throw invalidRequest();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw invalidRequest();
  }
  if (!isPlainObject(parsed)) throw invalidRequest();
  const allowed = (ALLOWED_FIELDS as Record<string, string>)[operation] ?? '';
  for (const field of Object.keys(parsed)) {
    if (!` ${allowed} `.includes(` ${field} `))
      throw new OfficeArgumentError(
        field === 'operation'
          ? 'office: operation belongs at the top level of the tool call, outside arguments. Remove arguments.operation and keep the top-level operation.'
          : `office: ${typedOperation} arguments accept only these fields: ${allowed || '(none)'}. Remove other fields.`
      );
  }
  if (
    allowed.split(' ').includes('documentId') &&
    (typeof parsed['documentId'] !== 'string' || parsed['documentId'].trim() === '')
  )
    throw new OfficeArgumentError(
      `office: ${typedOperation} requires arguments.documentId from the document receipt or selection.`
    );
  const args: OfficeArguments = {};
  // DisallowUnknownFields on the Arguments struct: every field must be one of
  // the declared controls even when the operation lists it.
  const declared = new Set([
    'requestKey',
    'operationId',
    'beforeVersion',
    'outline',
    'generationId',
    'pageIndex',
    'targetVersion',
    'targetFormat',
    'items',
    'options',
    'documentId',
    'attachmentId',
    'format',
    'title',
    'theme',
    'preflight',
    'baseVersion',
    'baseDigest',
    'commands',
    'plan',
    'proposalId',
    'proposalDigest',
    'acceptedPatchIndexes',
    'acceptedCommandIndexes',
    'slideId',
    'target',
    'offset',
    'contentOffset',
    'sourceOffset',
    'sourceSearch',
    'textSearch',
    'formulaDependencies',
    'snapshotId',
    'draftSequence',
    'reference'
  ]);
  for (const [field, value] of Object.entries(parsed)) {
    if (!declared.has(field)) throw invalidRequest();
    args[field as keyof OfficeArguments] = value as never;
  }
  if (
    args.operationId !== undefined &&
    (typeof args.operationId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        args.operationId
      ))
  )
    throw invalidRequest();
  if (
    args.requestKey !== undefined &&
    (typeof args.requestKey !== 'string' ||
      args.requestKey.length < 1 ||
      args.requestKey.length > 256)
  )
    throw invalidRequest();
  if (
    args.beforeVersion !== undefined &&
    (!Number.isSafeInteger(args.beforeVersion) || args.beforeVersion < 1)
  )
    throw invalidRequest();
  if (operation === 'readreference') {
    const reference = sessionDocumentReferenceSchema.safeParse(parsed['reference']);
    if (
      !reference.success ||
      reference.data.selection.documentId !== args.documentId ||
      (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0))
    )
      throw invalidRequest();
    args.reference = reference.data;
  }
  if ((args.title?.length ?? 0) > 1024 || (args.baseVersion ?? 0) < 0) throw invalidRequest();

  const sourcePartialConfirm = Object.prototype.hasOwnProperty.call(parsed, 'acceptedPatchIndexes');
  const commandPartialConfirm = Object.prototype.hasOwnProperty.call(
    parsed,
    'acceptedCommandIndexes'
  );
  const partialConfirm = sourcePartialConfirm || commandPartialConfirm;
  if (partialConfirm) {
    const indexes = commandPartialConfirm
      ? (args.acceptedCommandIndexes ?? [])
      : (args.acceptedPatchIndexes ?? []);
    if (
      (sourcePartialConfirm && commandPartialConfirm) ||
      operation !== 'confirm' ||
      indexes.length === 0 ||
      indexes.length > 100 ||
      (args.baseVersion ?? 0) < 1 ||
      (args.baseDigest?.length ?? 0) !== 64 ||
      (args.proposalDigest?.length ?? 0) !== 64
    )
      throw invalidRequest();
    for (const index of indexes) {
      if (!Number.isInteger(index) || index < 0 || index >= 100) throw invalidRequest();
    }
  }

  // Command typing accepts the RawMessage dual form: a native JSON array or
  // a JSON string carrying the array (decoded once).
  const commandList = (raw: unknown): unknown[] | null => {
    let list: unknown;
    if (typeof raw === 'string') {
      try {
        list = JSON.parse(raw);
      } catch {
        return null;
      }
    } else list = raw;
    if (!Array.isArray(list)) return null;
    return list;
  };
  const commandTypes = new Set<string>();
  const rawCommands = commandList(args.commands);
  if (Object.prototype.hasOwnProperty.call(parsed, 'commands') && rawCommands === null)
    throw new OfficeArgumentError(
      'office: commands must be a JSON array of command objects. Pass the array directly to avoid double escaping; a legacy string must decode to a valid JSON array.'
    );
  if (rawCommands !== null) {
    if (rawCommands.length < 1 || rawCommands.length > 100)
      throw new OfficeArgumentError(
        'office: commands must contain 1–100 edits. Split larger edits into batches and use the current authorized document revision.'
      );
    for (const item of rawCommands) {
      if (!isPlainObject(item) || typeof item['type'] !== 'string') throw invalidRequest();
      commandTypes.add(item['type']);
    }
  }
  const hasThemeCommand =
    operation === 'transact' && [...THEME_COMMANDS].some((theme) => commandTypes.has(theme));
  const hasReplaceAllCommand =
    (operation === 'transact' || operation === 'propose') && commandTypes.has('replaceAllText');

  /** Preview commands must be theme-only, 1–16 entries (legacy rule). */
  function commandsOnlyThemeMutations(raw: string | undefined): boolean {
    if (typeof raw !== 'string') return false;
    let list: unknown;
    try {
      list = JSON.parse(raw);
    } catch {
      return false;
    }
    if (!Array.isArray(list) || list.length < 1 || list.length > 16) return false;
    return list.every(
      (item) =>
        isPlainObject(item) && typeof item['type'] === 'string' && THEME_COMMANDS.has(item['type'])
    );
  }

  if (operation === 'export' && Object.prototype.hasOwnProperty.call(parsed, 'targetVersion')) {
    if (args.targetVersion === undefined || args.targetVersion < 1) throw invalidRequest();
  }
  if (operation === 'export' && Object.prototype.hasOwnProperty.call(parsed, 'targetFormat')) {
    // The only supported destination today; anything else is a hard request
    // error rather than silently exporting the native format.
    if (args.targetFormat !== 'pdf') throw invalidRequest();
  }
  if (operation === 'export' && Object.prototype.hasOwnProperty.call(parsed, 'options')) {
    // D-05: structural shape only — format applicability (sheetIds vs page
    // range vs slide geometry) is the service's call, where the document's
    // format is known.
    const raw = parsed['options'];
    if (!isPlainObject(raw)) throw invalidRequest();
    for (const field of Object.keys(raw)) {
      if (!['pageRange', 'sheetIds', 'orientation', 'margins'].includes(field))
        throw new OfficeArgumentError(
          `office: export options accept only pageRange, sheetIds, orientation and margins. Remove ${field}.`
        );
    }
    const options: PdfExportOptions = {};
    const range = raw['pageRange'];
    if (range !== undefined) {
      if (
        !isPlainObject(range) ||
        Object.keys(range).length !== 2 ||
        typeof range['from'] !== 'number' ||
        typeof range['to'] !== 'number' ||
        !Number.isSafeInteger(range['from']) ||
        !Number.isSafeInteger(range['to']) ||
        range['from'] < 1 ||
        range['from'] > range['to'] ||
        range['to'] > 2000
      )
        throw new OfficeArgumentError(
          'office: options.pageRange must be {from, to}: 1-based inclusive page numbers with from ≤ to ≤ 2000.'
        );
      options.pageRange = { from: range['from'], to: range['to'] };
    }
    const sheetIds = raw['sheetIds'];
    if (sheetIds !== undefined) {
      if (!Array.isArray(sheetIds) || sheetIds.length < 1 || sheetIds.length > 30)
        throw new OfficeArgumentError(
          'office: options.sheetIds must be a JSON array of 1–30 sheet ids.'
        );
      const seen = new Set<string>();
      for (const id of sheetIds) {
        if (typeof id !== 'string' || id.trim() === '' || id.length > 128) throw invalidRequest();
        if (seen.has(id))
          throw new OfficeArgumentError(
            `office: options.sheetIds lists ${id} more than once; each sheet is exported once.`
          );
        seen.add(id);
      }
      options.sheetIds = [...sheetIds];
    }
    const orientation = raw['orientation'];
    if (orientation !== undefined) {
      if (orientation !== 'portrait' && orientation !== 'landscape') throw invalidRequest();
      options.orientation = orientation;
    }
    const margins = raw['margins'];
    if (margins !== undefined) {
      if (!isPlainObject(margins) || Object.keys(margins).length !== 4)
        throw new OfficeArgumentError(
          'office: options.margins must be exactly {top, right, bottom, left} in millimeters.'
        );
      const values: number[] = [];
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const value = margins[side];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 5 || value > 50)
          throw new OfficeArgumentError(
            'office: options.margins values are millimeters between 5 and 50 on every side.'
          );
        values.push(value);
      }
      options.margins = {
        top: values[0]!,
        right: values[1]!,
        bottom: values[2]!,
        left: values[3]!
      };
    }
    if (Object.keys(options).length === 0)
      throw new OfficeArgumentError(
        'office: export options were given but empty; omit options entirely or set pageRange, sheetIds, orientation or margins.'
      );
    args.options = options;
  }
  if (operation === 'exportbatch') {
    // E-06: 1–20 pinned per-file requests. Only document controls travel in
    // each item — authority always comes from the invocation context.
    const rawItems = parsed['items'];
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 20)
      throw new OfficeArgumentError(
        'office: exportbatch requires arguments.items as a JSON array of 1–20 file requests ({documentId, targetVersion?, targetFormat?}).'
      );
    const items: ExportBatchItem[] = rawItems.map((entry) => {
      if (!isPlainObject(entry)) throw invalidRequest();
      for (const field of Object.keys(entry)) {
        if (!['documentId', 'targetVersion', 'targetFormat'].includes(field))
          throw new OfficeArgumentError(
            `office: exportbatch items accept only documentId, targetVersion and targetFormat. Remove ${field}.`
          );
      }
      const documentId = entry['documentId'];
      if (typeof documentId !== 'string' || documentId.trim() === '') throw invalidRequest();
      const targetVersion = entry['targetVersion'];
      if (
        targetVersion !== undefined &&
        (typeof targetVersion !== 'number' ||
          !Number.isSafeInteger(targetVersion) ||
          targetVersion < 1)
      )
        throw invalidRequest();
      const targetFormat = entry['targetFormat'];
      if (targetFormat !== undefined && targetFormat !== 'pdf') throw invalidRequest();
      return {
        documentId,
        ...(targetVersion !== undefined ? { targetVersion } : {}),
        ...(targetFormat !== undefined ? { targetFormat: 'pdf' as const } : {})
      };
    });
    args.items = items;
  }

  if (operation === 'inspect') {
    for (const [field, maximum] of [
      ['offset', 100_000],
      ['contentOffset', 10_000_000],
      ['sourceOffset', 20_000_000]
    ] as const) {
      if (
        Object.prototype.hasOwnProperty.call(parsed, field) &&
        (!Number.isInteger(args[field]) ||
          (args[field] as number) < 0 ||
          (args[field] as number) > maximum)
      )
        throw invalidRequest();
    }
    for (const field of ['sourceSearch', 'textSearch'] as const) {
      if (
        Object.prototype.hasOwnProperty.call(parsed, field) &&
        (typeof args[field] !== 'string' || args[field] === '' || [...args[field]].length > 256)
      )
        throw invalidRequest();
    }
    if (
      parsed['sourceSearch'] !== undefined &&
      (args.sourceOffset !== undefined ||
        args.target !== undefined ||
        args.textSearch !== undefined)
    )
      throw invalidRequest();
    if (
      parsed['textSearch'] !== undefined &&
      (args.sourceOffset !== undefined ||
        args.offset !== undefined ||
        args.contentOffset !== undefined ||
        args.formulaDependencies !== undefined)
    )
      throw invalidRequest();
    if (
      Object.prototype.hasOwnProperty.call(parsed, 'formulaDependencies') &&
      (args.formulaDependencies !== true ||
        !isPlainObject(args.target) ||
        typeof args.target['sheetId'] !== 'string' ||
        typeof args.target['cell'] !== 'string')
    )
      throw invalidRequest();
  }

  const hasPreviewCommands = Object.prototype.hasOwnProperty.call(parsed, 'commands');
  const hasPreviewTheme = Object.prototype.hasOwnProperty.call(parsed, 'theme');
  const previewRender = operation === 'render' && (args.theme !== undefined || hasPreviewCommands);
  if (operation === 'render' && hasPreviewCommands && hasPreviewTheme) {
    // Both preview controls together are ambiguous and rejected (legacy rule).
    throw invalidRequest();
  }
  if (previewRender) {
    if ((args.baseVersion ?? 0) < 1 || (args.baseDigest?.length ?? 0) !== 64)
      throw invalidRequest();
    if (hasPreviewCommands && !commandsOnlyThemeMutations(args.commands)) throw invalidRequest();
    const hasPreflight = Object.prototype.hasOwnProperty.call(parsed, 'preflight');
    const hasSlideId = Object.prototype.hasOwnProperty.call(parsed, 'slideId');
    if (hasPreflight && (args.preflight !== true || hasSlideId)) throw invalidRequest();
    const required = hasPreviewCommands ? ['commands'] : ['theme'];
    if (!hasPreflight) required.push('slideId');
    for (const field of ['baseVersion', 'baseDigest', ...required]) {
      if (
        !Object.prototype.hasOwnProperty.call(parsed, field) ||
        parsed[field as keyof typeof parsed] === null
      )
        throw invalidRequest();
    }
  } else if (operation === 'render') {
    for (const field of ['baseVersion', 'baseDigest', 'theme', 'commands', 'preflight']) {
      if (Object.prototype.hasOwnProperty.call(parsed, field)) throw invalidRequest();
    }
  }

  if (
    ['transact', 'propose', 'compose', 'undo', 'confirm', 'reject', 'export', 'snapshot'].includes(
      operation
    ) &&
    (parsed['baseVersion'] !== undefined || parsed['baseDigest'] !== undefined)
  ) {
    const hasVersion = Object.prototype.hasOwnProperty.call(parsed, 'baseVersion');
    const hasDigest = Object.prototype.hasOwnProperty.call(parsed, 'baseDigest');
    if (hasVersion !== hasDigest) throw invalidRequest();
    if ((args.baseVersion ?? 0) < 1 || !/^[0-9a-f]{64}$/.test(args.baseDigest ?? ''))
      throw invalidRequest();
  }
  if (
    args.snapshotId !== undefined &&
    (typeof args.snapshotId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        args.snapshotId
      ))
  )
    throw invalidRequest();
  if (
    operation === 'snapshot' &&
    (args.baseVersion === undefined ||
      args.baseDigest === undefined ||
      rawCommands === null ||
      !Number.isSafeInteger(args.draftSequence) ||
      (args.draftSequence ?? -1) < 0)
  )
    throw invalidRequest();

  return {
    operation: typedOperation,
    args,
    fields: new Map(Object.entries(parsed)),
    partialConfirm,
    sourcePartialConfirm,
    commandPartialConfirm,
    hasThemeCommand,
    hasReplaceAllCommand,
    previewRender
  };
}

/** Legacy request digest: sha256(operation 0x00 canonical(args)). */
export function requestDigest(operation: string, args: OfficeArguments): string {
  return createHash('sha256')
    .update(`${operation}\u0000${JSON.stringify(sortObject(args))}`, 'utf8')
    .digest('hex');
}

function sortObject(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sortObject);
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => [k, sortObject(v)]);
  return Object.fromEntries(entries);
}

export function assertFieldPresent(parsed: Map<string, unknown>, field: string): void {
  if (!parsed.has(field) || parsed.get(field) === null) throw invalidRequest();
}

export function assertAbsentOrNull(parsed: Map<string, unknown>, field: string): void {
  if (parsed.has(field) && parsed.get(field) === null) throw invalidRequest();
}
