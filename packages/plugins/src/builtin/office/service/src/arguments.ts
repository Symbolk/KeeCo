import { utf8ByteLength } from '@keeco/contracts/utf8';
import { DECK_PLAN_SCHEMA, WORD_PLAN_SCHEMA } from './compose-schema.js';
import { DECK_THEMES, SLIDE_LAYOUTS, MAX_OFFICE_CONTROL_BYTES } from '@keeco/office-kernel';
import { sha256Hex } from '@keeco/contracts/sha256';
import { invalidRequest, OfficeArgumentError } from './errors.js';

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
  'generatepage',
  'inspect',
  'listproposals',
  'open',
  'propose',
  'reject',
  'render',
  'startgeneration',
  'transact',
  'undo',
  'updateoutline',
  'listtemplates',
  'listthemes',
  'savetemplate',
  'confirmtemplate',
  'revoketemplate',
  'listbrands',
  'savebrand',
  'applybrand',
  'getdefaults',
  'setdefaults',
  'previewtemplate'
] as const;

export type Operation = (typeof OPERATIONS)[number];

/** Legacy IsMutation: read-only operations run without an idempotency key. */
export function isMutation(operation: Operation): boolean {
  return (
    operation !== 'capabilities' &&
    operation !== 'inspect' &&
    operation !== 'render' &&
    operation !== 'listproposals' &&
    operation !== 'listtemplates' &&
    operation !== 'listthemes' &&
    operation !== 'listbrands' &&
    operation !== 'getdefaults' &&
    operation !== 'previewtemplate'
  );
}

/** Legacy per-operation allowed field set; unknown or authority-like fields are hard errors. */
const ALLOWED_FIELDS: Record<Operation, string> = {
  capabilities: '',
  create: 'title theme format plan template variant',
  open: 'attachmentId',
  inspect:
    'documentId target baseVersion baseDigest targetVersion offset contentOffset sourceOffset sourceSearch textSearch formulaDependencies',
  render:
    'documentId slideId target targetVersion theme commands preflight baseVersion baseDigest title format variant',
  listproposals: 'documentId',
  transact: 'documentId baseVersion baseDigest commands',
  propose: 'documentId baseVersion baseDigest commands',
  compose: 'documentId baseVersion baseDigest plan',
  export: 'documentId baseVersion baseDigest targetVersion',
  undo: 'documentId baseVersion baseDigest targetVersion',
  startgeneration: 'documentId outline',
  generatepage: 'documentId generationId pageIndex plan',
  updateoutline: 'documentId outline',
  confirm:
    'documentId baseVersion baseDigest proposalId proposalDigest acceptedPatchIndexes acceptedCommandIndexes',
  reject: 'documentId baseVersion baseDigest proposalId proposalDigest',
  listtemplates: 'format kind tag source',
  listthemes: 'format',
  savetemplate: 'key name format kind attachmentId documentId',
  confirmtemplate: 'revisionId purposes',
  revoketemplate: 'revisionId',
  listbrands: '',
  savebrand: 'key name colors fonts attachmentId',
  applybrand: 'documentId baseVersion baseDigest brandId',
  getdefaults: '',
  setdefaults: 'themeId brandId',
  previewtemplate: 'template variant'
};

/** Native tool schemas are projections of the parser's operation field authority.
 * Shared plugin callers retain the operation envelope; no operation may acquire
 * another operation's controls just because both use OfficeArguments. */
export function officeOperationArgumentSchema(
  operation: Operation,
  commonProperties: Record<string, unknown>
): Record<string, unknown> {
  const fields = ALLOWED_FIELDS[operation].split(' ').filter(Boolean);
  const nonempty = { type: 'string', minLength: 1 };
  const properties: Record<string, unknown> = {
    attachmentId: nonempty,
    outline: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1 },
        designMode: {
          type: 'string',
          enum: ['preserveTemplate', 'newTheme'],
          description:
            'New layouts/themes require explicit newTheme. Start defaults to preserveTemplate and requires a real templateSlideId for every page. Update inherits the saved mode; explicit changes are allowed only before any page is generated.'
        },
        theme: {
          type: 'string',
          enum: Object.keys(DECK_THEMES),
          description: 'Only for newTheme. Saved with the outline; generatepage inherits it.'
        },
        replaceExisting: { type: 'boolean' },
        pages: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', minLength: 1 },
              purpose: { type: 'string', minLength: 1, maxLength: 2000 },
              layout: { type: 'string', enum: [...SLIDE_LAYOUTS] },
              templateSlideId: nonempty
            },
            required: ['title', 'purpose'],
            additionalProperties: false
          }
        }
      },
      required: ['title', 'pages'],
      additionalProperties: false
    },
    generationId: nonempty,
    pageIndex: { type: 'integer', minimum: 1 },
    proposalId: nonempty,
    proposalDigest: { type: 'string', minLength: 64, maxLength: 64 },
    acceptedPatchIndexes: {
      type: 'array',
      minItems: 1,

      items: { type: 'integer', minimum: 0 }
    },
    acceptedCommandIndexes: {
      type: 'array',
      minItems: 1,

      items: { type: 'integer', minimum: 0 }
    },
    slideId: nonempty,
    target: { type: 'object' },
    preflight: { type: 'boolean', const: true },
    offset: { type: 'integer', minimum: 0 },
    contentOffset: { type: 'integer', minimum: 0 },
    sourceOffset: { type: 'integer', minimum: 0 },
    sourceSearch: { type: 'string', minLength: 1, maxLength: 256 },
    textSearch: { type: 'string', minLength: 1, maxLength: 256 },
    formulaDependencies: { type: 'boolean', const: true },
    template: {
      type: 'object',
      properties: { templateId: nonempty, revisionId: nonempty },
      required: ['templateId'],
      additionalProperties: false
    },
    kind: { type: 'string', enum: ['theme', 'template'] },
    tag: nonempty,
    source: { type: 'string', enum: ['personal', 'enterprise', 'builtin'] },
    key: { type: 'string', minLength: 1, maxLength: 128 },
    name: nonempty,
    revisionId: nonempty,
    purposes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          order: { type: 'integer', minimum: 1 },
          purpose: { type: 'string', minLength: 1, maxLength: 40 }
        },
        required: ['order', 'purpose'],
        additionalProperties: false
      }
    },
    colors: { type: 'object' },
    fonts: { type: 'object' },
    brandId: { type: 'string', maxLength: 80 },
    themeId: { type: 'string', maxLength: 80 },
    variant: { type: 'string', minLength: 1, maxLength: 40 },
    ...commonProperties,
    documentId: { ...(commonProperties.documentId as object), ...nonempty }
  };
  if (operation === 'compose') properties.plan = { anyOf: [DECK_PLAN_SCHEMA, WORD_PLAN_SCHEMA] };
  if (operation === 'generatepage')
    properties.plan = {
      ...DECK_PLAN_SCHEMA,
      required: ['slides'],
      properties: {
        ...DECK_PLAN_SCHEMA.properties,
        slides: {
          ...DECK_PLAN_SCHEMA.properties.slides,
          minItems: 1,
          maxItems: 1,
          items: { ...DECK_PLAN_SCHEMA.properties.slides.items, required: [] }
        }
      }
    };
  if (operation === 'create') properties.plan = WORD_PLAN_SCHEMA;
  // These are unconditional requirements of parseInvocation/the operation handler.
  // Revision controls remain optional at schema level: they depend on format or
  // preview mode and are checked by the same parser and document authority.
  const required =
    fields.includes('documentId') && operation !== 'savetemplate' ? ['documentId'] : [];
  if (operation === 'savetemplate') required.push('name', 'format', 'kind');
  if (operation === 'open') required.push('attachmentId');
  if (operation === 'startgeneration' || operation === 'updateoutline') required.push('outline');
  if (operation === 'compose' || operation === 'generatepage') required.push('plan');
  if (operation === 'compose') required.push('baseVersion', 'baseDigest');
  if (operation === 'transact' || operation === 'propose') required.push('commands');
  if (operation === 'confirm' || operation === 'reject') required.push('proposalId');
  if (operation === 'confirmtemplate') required.push('revisionId', 'purposes');
  if (operation === 'revoketemplate') required.push('revisionId');
  return {
    type: 'object',
    properties: Object.fromEntries(
      fields.map((field) => {
        if (!properties[field]) throw new Error(`office_argument_schema_missing:${field}`);
        return [field, properties[field]];
      })
    ),
    required,
    additionalProperties: false
  };
}

const THEME_COMMANDS = new Set([
  'applyTheme',
  'setThemeFonts',
  'setThemeColors',
  'setMasterBackground',
  'rearrangeTheme',
  'setSlideLayout',
  'convertLegacy'
]);

export interface OfficeArguments {
  outline?: unknown;
  generationId?: string;
  pageIndex?: number;
  targetVersion?: number;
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
  template?: { templateId?: string; revisionId?: string };
  kind?: string;
  tag?: string;
  source?: string;
  key?: string;
  name?: string;
  colors?: Record<string, unknown>;
  fonts?: Record<string, unknown>;
  brandId?: string;
  themeId?: string;
  variant?: string;
  revisionId?: string;
  purposes?: { order: number; purpose: string }[];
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
  if (body.length === 0) throw invalidRequest();
  if (utf8ByteLength(body) > MAX_OFFICE_CONTROL_BYTES)
    throw new OfficeArgumentError(
      `office: 本次提交超过 ${MAX_OFFICE_CONTROL_BYTES} 字节处理预算，请分批提交；这不是文档页数或工作表数量上限。`
    );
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
          : typedOperation === 'compose' && field === 'replaceExisting'
            ? 'office: compose arguments accept only documentId, baseVersion, baseDigest and plan. Put replaceExisting inside plan: {kind:"docx",title:"Report",replaceExisting:true,blocks:[...]}; false appends, true replaces the body.'
            : `office: ${typedOperation} arguments accept only these fields: ${allowed || '(none)'}. Remove other fields.`
      );
  }
  const themeChoicePreview =
    typedOperation === 'render' &&
    typeof parsed['theme'] === 'string' &&
    parsed['theme'].trim() !== '' &&
    typeof parsed['title'] === 'string' &&
    parsed['title'].trim() !== '' &&
    parsed['documentId'] === undefined;
  if (
    allowed.split(' ').includes('documentId') &&
    typedOperation !== 'savetemplate' &&
    !themeChoicePreview &&
    (typeof parsed['documentId'] !== 'string' || parsed['documentId'].trim() === '')
  )
    throw new OfficeArgumentError(
      `office: ${typedOperation} requires arguments.documentId from the document receipt or selection.`
    );
  const args: OfficeArguments = {};
  // DisallowUnknownFields on the Arguments struct: every field must be one of
  // the declared controls even when the operation lists it.
  const declared = new Set([
    'outline',
    'generationId',
    'pageIndex',
    'targetVersion',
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
    'template',
    'kind',
    'tag',
    'source',
    'key',
    'name',
    'colors',
    'fonts',
    'brandId',
    'themeId',
    'variant',
    'revisionId',
    'purposes'
  ]);
  for (const [field, value] of Object.entries(parsed)) {
    if (!declared.has(field)) throw invalidRequest();
    args[field as keyof OfficeArguments] = value as never;
  }
  if ((args.baseVersion ?? 0) < 0) throw invalidRequest();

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
      (args.baseVersion ?? 0) < 1 ||
      (args.baseDigest?.length ?? 0) !== 64 ||
      (args.proposalDigest?.length ?? 0) !== 64
    )
      throw invalidRequest();
    for (const index of indexes) {
      if (!Number.isSafeInteger(index) || index < 0) throw invalidRequest();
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
    if (rawCommands.length < 1)
      throw new OfficeArgumentError('office: commands must contain at least one edit.');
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
  function commandsOnlyThemeMutations(raw: unknown): boolean {
    let list: unknown = raw;
    if (typeof raw === 'string') {
      try {
        list = JSON.parse(raw);
      } catch {
        return false;
      }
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

  if (operation === 'inspect') {
    for (const field of ['offset', 'contentOffset', 'sourceOffset'] as const) {
      if (
        Object.prototype.hasOwnProperty.call(parsed, field) &&
        (!Number.isSafeInteger(args[field]) || (args[field] as number) < 0)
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
  const hasRenderDocument = Object.prototype.hasOwnProperty.call(parsed, 'documentId');
  const themeChoice =
    operation === 'render' && !hasRenderDocument && hasPreviewTheme && !hasPreviewCommands;
  const previewRender =
    operation === 'render' && hasRenderDocument && (args.theme !== undefined || hasPreviewCommands);
  if (themeChoice) {
    if (!args.theme?.trim() || !args.title?.trim()) throw invalidRequest();
    if (args.format !== undefined && args.format !== 'pptx')
      throw new OfficeArgumentError('选主题的预览只提供演示文稿。');
    for (const field of [
      'slideId',
      'target',
      'targetVersion',
      'preflight',
      'baseVersion',
      'baseDigest'
    ]) {
      if (Object.prototype.hasOwnProperty.call(parsed, field)) throw invalidRequest();
    }
  }
  if (operation === 'render' && Object.prototype.hasOwnProperty.call(parsed, 'targetVersion')) {
    if (!args.targetVersion || args.targetVersion < 1 || previewRender) throw invalidRequest();
  }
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
  } else if (operation === 'render' && !themeChoice) {
    for (const field of [
      'baseVersion',
      'baseDigest',
      'theme',
      'commands',
      'preflight',
      'title',
      'format',
      'variant'
    ]) {
      if (Object.prototype.hasOwnProperty.call(parsed, field)) throw invalidRequest();
    }
  }

  if (
    (hasThemeCommand || hasReplaceAllCommand) &&
    (parsed['baseVersion'] !== undefined || parsed['baseDigest'] !== undefined)
  ) {
    const hasVersion = Object.prototype.hasOwnProperty.call(parsed, 'baseVersion');
    const hasDigest = Object.prototype.hasOwnProperty.call(parsed, 'baseDigest');
    if (hasVersion !== hasDigest || (hasReplaceAllCommand && !hasVersion)) throw invalidRequest();
    if ((args.baseVersion ?? 0) < 1 || (args.baseDigest?.length ?? 0) !== 64)
      throw invalidRequest();
  }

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
  return sha256Hex(`${operation}\u0000${JSON.stringify(sortObject(args))}`);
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
