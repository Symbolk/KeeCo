import type { Pool } from 'pg';
import type { ExecutionCommand, ExecutionReceipt } from '@keeco/contracts';
import { documentDigest, type DocumentActor } from '@keeco/document';
import {
  OfficeServiceError,
  OPERATIONS,
  isMutation,
  reviewScopeValid,
  xlsxCellPosition,
  xlsxRangeBounds,
  xlsxScopeContainsCell,
  type OfficeInvocationContext,
  type ReviewScope
} from '@keeco/office';
import type {
  ExecutionRuntimeContext,
  ExecutionTarget,
  InvocationContext,
  ToolCapability
} from '@keeco/agent-runtime';
import { isOfficeOperation } from './office.js';

/** A Collaboration-native capability, deliberately outside the Agent plugin namespace. */
export const COLLABORATION_OFFICE_CAPABILITY = 'collaboration.office';

export interface CollaborationOfficeTargetOptions {
  pool: Pool;
  invoke(
    context: OfficeInvocationContext,
    operation: string,
    body: string,
    key: string
  ): Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function narrowed(scope: ReviewScope): boolean {
  return Boolean(
    scope.slideId ||
    scope.elementId ||
    scope.blockId ||
    scope.sheetId ||
    scope.cell ||
    scope.range ||
    scope.endCharacter ||
    scope.page ||
    scope.annotationId
  );
}

function xlsxReadTarget(
  scopes: readonly ReviewScope[],
  requested: unknown
): Record<string, unknown> {
  const selected = scopes.filter((scope) => scope.format === 'xlsx');
  const sheetIds = new Set(selected.map((scope) => scope.sheetId).filter(Boolean));
  if (selected.length === 0 || sheetIds.size !== 1)
    throw new OfficeServiceError('review_scope_denied', 'select one worksheet per read');
  const sheetId = [...sheetIds][0]!;
  let top = 1;
  let left = 1;
  let bottom = 50;
  let right = 20;
  const selectedBounds = selected.flatMap((scope) => {
    const bounds = scope.range
      ? xlsxRangeBounds(scope.range)
      : scope.cell
        ? xlsxRangeBounds(scope.cell)
        : null;
    return bounds ? [bounds] : [];
  });
  if (selectedBounds.length > 0) {
    top = Math.min(...selectedBounds.map((bounds) => bounds.top));
    left = Math.min(...selectedBounds.map((bounds) => bounds.left));
    bottom = Math.min(...selectedBounds.map((bounds) => bounds.bottom));
    right = Math.min(...selectedBounds.map((bounds) => bounds.right));
  }
  if (requested !== undefined) {
    if (!isRecord(requested) || requested['sheetId'] !== sheetId)
      throw new OfficeServiceError('review_scope_denied', 'worksheet target is outside selection');
    if (typeof requested['cell'] === 'string') {
      const cell = xlsxCellPosition(requested['cell']);
      if (
        !cell ||
        !selected.some((scope) =>
          xlsxScopeContainsCell(scope, sheetId, requested['cell'] as string)
        )
      )
        throw new OfficeServiceError('review_scope_denied', 'cell is outside selection');
      top = bottom = cell.row;
      left = right = cell.column;
    } else {
      const rowStart = requested['rowStart'];
      const columnStart = requested['columnStart'];
      const rowCount = requested['rowCount'];
      const columnCount = requested['columnCount'];
      if (
        !Number.isInteger(rowStart) ||
        !Number.isInteger(columnStart) ||
        !Number.isInteger(rowCount) ||
        !Number.isInteger(columnCount) ||
        (rowStart as number) < 1 ||
        (columnStart as number) < 1 ||
        (rowCount as number) < 1 ||
        (columnCount as number) < 1 ||
        (rowCount as number) > 50 ||
        (columnCount as number) > 20 ||
        (rowStart as number) + (rowCount as number) > 1_048_577 ||
        (columnStart as number) + (columnCount as number) > 16_385
      )
        throw new OfficeServiceError('review_scope_denied', 'worksheet window is invalid');
      top = rowStart as number;
      left = columnStart as number;
      bottom = top + (rowCount as number) - 1;
      right = left + (columnCount as number) - 1;
      if (
        selectedBounds.length > 0 &&
        !selectedBounds.some(
          (bounds) =>
            top <= bounds.bottom &&
            bottom >= bounds.top &&
            left <= bounds.right &&
            right >= bounds.left
        )
      )
        throw new OfficeServiceError(
          'review_scope_denied',
          'worksheet window is outside selection'
        );
    }
  }
  return {
    sheetId,
    rowStart: top,
    columnStart: left,
    rowCount: Math.min(bottom - top + 1, 50),
    columnCount: Math.min(right - left + 1, 20)
  };
}

function scopedMetadata(
  metadata: unknown,
  scopes: readonly ReviewScope[]
): Record<string, unknown> {
  if (!isRecord(metadata))
    throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
  const format = scopes[0]?.format;
  if (format === 'docx') {
    const blocks = metadata['blocks'];
    if (!Array.isArray(blocks))
      throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
    const ids = new Set(scopes.map((scope) => scope.blockId).filter(Boolean));
    return {
      kind: 'docx',
      partial: true,
      blocks: blocks.filter((block) => isRecord(block) && ids.has(block['blockId'] as string))
    };
  }
  if (format === 'code' || format === 'markdown' || format === 'text') {
    if (
      scopes.length !== 1 ||
      typeof metadata['text'] !== 'string' ||
      !Number.isInteger(metadata['startCharacter'])
    )
      throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
    const scope = scopes[0]!;
    const windowStart = metadata['startCharacter'] as number;
    const start = Math.max(scope.startCharacter ?? 0, windowStart);
    const end = Math.min(scope.endCharacter ?? 0, windowStart + [...metadata['text']].length);
    return {
      kind: format,
      partial: true,
      startCharacter: start,
      endCharacter: Math.max(start, end),
      text: [...metadata['text']]
        .slice(start - windowStart, Math.max(start, end) - windowStart)
        .join('')
    };
  }
  if (format === 'pptx') {
    const view = isRecord(metadata['inspect']) ? metadata['inspect'] : metadata;
    if (!Array.isArray(view['slides']))
      throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
    const slides = view['slides'].flatMap((rawSlide: unknown) => {
      if (!isRecord(rawSlide) || typeof rawSlide['slideId'] !== 'string') return [];
      const matching = scopes.filter((scope) => scope.slideId === rawSlide['slideId']);
      if (!matching.length) return [];
      if (!Array.isArray(rawSlide['elements']))
        throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
      const wholeSlide = matching.some((scope) => !scope.elementId);
      return [
        {
          slideId: rawSlide['slideId'],
          elements: wholeSlide
            ? rawSlide['elements']
            : rawSlide['elements'].filter(
                (element: unknown) =>
                  isRecord(element) &&
                  matching.some((scope) => scope.elementId === element['elementId'])
              )
        }
      ];
    });
    return { protocolVersion: view['protocolVersion'], partial: true, slides };
  }
  if (format === 'xlsx') {
    if (!Array.isArray(metadata['sheets']))
      throw new OfficeServiceError('review_scope_denied', 'scoped worksheet view unavailable');
    const sheets = metadata['sheets'].flatMap((rawSheet: unknown) => {
      if (!isRecord(rawSheet) || typeof rawSheet['sheetId'] !== 'string') return [];
      const matching = scopes.filter((scope) => scope.sheetId === rawSheet['sheetId']);
      if (!matching.length) return [];
      if (!Array.isArray(rawSheet['cells']))
        throw new OfficeServiceError('review_scope_denied', 'scoped worksheet cells unavailable');
      return [
        {
          sheetId: rawSheet['sheetId'],
          name: rawSheet['name'],
          cells: rawSheet['cells'].filter(
            (cell: unknown) =>
              isRecord(cell) &&
              typeof cell['cell'] === 'string' &&
              matching.some((scope) =>
                xlsxScopeContainsCell(scope, rawSheet['sheetId'] as string, cell['cell'] as string)
              )
          )
        }
      ];
    });
    if (sheets.length === 0)
      throw new OfficeServiceError('review_scope_denied', 'selected worksheet was not returned');
    return { kind: 'xlsx', partial: true, sheets };
  }
  if (format === 'pdf') {
    if (!Array.isArray(metadata['pages']) || metadata['partial'] !== true)
      throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
    return {
      kind: 'pdf',
      partial: true,
      pages: metadata['pages'],
      target: metadata['target'],
      textExtraction: metadata['textExtraction']
    };
  }
  throw new OfficeServiceError('review_scope_denied', 'scoped view unavailable');
}

function scopedResult(
  result: Record<string, unknown>,
  scopes: readonly ReviewScope[]
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const field of [
    'documentId',
    'version',
    'digest',
    'format',
    'sourceName',
    'proposalId',
    'proposalDigest',
    'status'
  ]) {
    if (result[field] !== undefined) safe[field] = result[field];
  }
  if (result['metadata'] !== undefined)
    safe['metadata'] = scopedMetadata(result['metadata'], scopes);
  if (result['candidate'] !== undefined)
    safe['candidate'] = scopedMetadata(result['candidate'], scopes);
  return safe;
}

const SAFE_GATE_ERRORS = new Set([
  'office_capability_invalid',
  'office_invocation_unsealed',
  'office_collaboration_access_denied',
  'office_operation_invalid',
  'office_arguments_invalid',
  'office_result_invalid'
]);

function safeFailureCode(cause: unknown): string {
  if (cause instanceof OfficeServiceError) return cause.code;
  if (cause instanceof Error && SAFE_GATE_ERRORS.has(cause.message)) return cause.message;
  return 'office_unavailable';
}

function validInvocation(value: unknown): value is InvocationContext {
  if (!isRecord(value) || !isRecord(value['principal']) || !isRecord(value['tool'])) return false;
  const principal = value['principal'];
  const tool = value['tool'];
  return (
    typeof value['runId'] === 'string' &&
    typeof value['callId'] === 'string' &&
    typeof value['attemptId'] === 'string' &&
    value['agentReleaseId'] === null &&
    principal['subjectKind'] === 'user' &&
    typeof principal['subjectId'] === 'string' &&
    typeof principal['tenantId'] === 'string' &&
    typeof principal['workspaceId'] === 'string' &&
    tool['capability'] === COLLABORATION_OFFICE_CAPABILITY &&
    tool['capabilityVersion'] === '1.0.0' &&
    tool['plugin'] === null
  );
}

/**
 * The sealed inner run must still belong to a durable outer Collaboration run
 * with the same principal. A free Agent run cannot borrow this target merely
 * by naming its capability, and model arguments never choose the actor.
 */
async function authorizeCollaboration(
  pool: Pool,
  invocation: InvocationContext
): Promise<ReviewScope[] | null> {
  const principal = invocation.principal;
  const result = await pool.query(
    `SELECT r.context_snapshot->'officeReviews' AS office_reviews FROM collaboration_runs r
     JOIN agent_runs n ON n.id=$1 AND n.tenant_id=r.tenant_id AND n.workspace_id=r.workspace_id
     JOIN collaboration_participants p ON p.collaboration_id=r.collaboration_id
       AND p.principal_type='human' AND p.principal_id=$4 AND p.status='active'
     WHERE r.tenant_id=$2 AND r.workspace_id=$3
       AND (r.inner_run_id=$1 OR r.continuation_run_id=$1)
       AND r.principal->>'subjectKind'='user' AND r.principal->>'subjectId'=$4
       AND n.input->'context'->>'kind'='collaboration'
       AND n.input->'context'->>'id'=r.id
       AND n.input->'context'->>'digest'=r.context_snapshot->>'digest'
     LIMIT 1`,
    [invocation.runId, principal.tenantId, principal.workspaceId, principal.subjectId]
  );
  if (result.rowCount !== 1 || !result.rows[0]) return null;
  const reviews: unknown = result.rows[0]['office_reviews'];
  if (reviews === null) return [];
  if (
    !Array.isArray(reviews) ||
    reviews.length < 1 ||
    reviews.length > 16 ||
    !reviews.every(reviewScopeValid)
  )
    return null;
  return reviews as ReviewScope[];
}

const capability: ToolCapability = {
  id: COLLABORATION_OFFICE_CAPABILITY,
  version: '1.0.0',
  // Conservative bound: reads share the target with Document mutations.
  sideEffect: 'idempotent',
  sideEffectForInput(input) {
    const operation = input['operation'];
    return typeof operation === 'string' &&
      isOfficeOperation(operation) &&
      isRecord(input['arguments']) &&
      !isMutation(operation)
      ? 'none'
      : 'idempotent';
  },
  description:
    'Create, inspect, edit and export durable Office documents in this collaboration. Use capabilities first. Create with arguments {"title":"Document title","format":"pptx"} or format "docx" or "xlsx"; the title determines the filename. For a TypeScript source file use {"title":"example.ts","format":"code"}: code titles must be portable filenames with a supported source extension. Do not pass filename, name or slides to create. Inspect with {"documentId":"..."} to obtain version, digest, current text for source files and, for PPTX, slideId. XLSX inspect returns worksheet IDs and a bounded cell window; use target {"sheetId":"s1","cell":"A1"} for one cell. XLSX writes use setTableCell with sheetId, cell and value (string) or number, or setCellFormula with sheetId, cell and formula. XLSX styling and sorting are not available. A selected document reference limits inspect output to the selected content and the exact reviewed revision. After a selected-range transact, confirm the saved version and digest from its receipt; a new selection is needed to inspect the new revision. To write, call transact with documentId, baseVersion, baseDigest and commands (a JSON-encoded string of Office commands). For code, Markdown and text, replaceSourceText accepts only type, find, replacement, expectedMatches, e.g. [{"type":"replaceSourceText","find":"old","replacement":"new","expectedMatches":1}]. To edit an exact inspected source range instead, patchSourceRange accepts only type, startCharacter, endCharacter, expectedText and replacement. A selected source range permits only patchSourceRange within that exact range; replaceSourceText is refused even when its text appears in the selection. Do not mix the two source command shapes; character positions are Unicode scalar indexes, not UTF-16 offsets. For DOCX, insertParagraph accepts type, text, optional style and optional afterBlockId; do not pass clientRef. DOCX insertTable accepts only type, rows (integer 1-20), columns (integer 1-10) and optional afterBlockId, e.g. [{"type":"insertTable","afterBlockId":"p3","rows":3,"columns":2}]. It creates empty cells; never pass cell data, columnCount or array-valued rows. Inspect the saved table to obtain its cell paragraph blockIds, then fill each cell with DOCX setTextBody commands containing type, blockId and text using a new baseVersion and baseDigest. To replace text in one DOCX paragraph, use replaceAllText with find, replacement, expectedMatches and optional blockIds array, e.g. [{"type":"replaceAllText","find":"old","replacement":"new","expectedMatches":1,"blockIds":["p4"]}]. Do not use expectedText or blockId with DOCX replaceAllText. For PPTX, replaceText accepts elementId, expectedText and text (not replacement); replaceAllText accepts find, replacement and expectedMatches. PPTX setTextBody accepts elementId and paragraphs:[{runs:[{text:"new text"}]}], not a top-level text field. PPTX insertTextBox requires slideId, clientRef, text and xEmu/yEmu/cxEmu/cyEmu; omitting slideId never creates a page. To create another PPTX page use insertSlide with clientRef, optional afterSlideId, title, layout and bullets. Inspect unscoped documents again to verify the saved revision. Never report a document as created or edited without succeeded tool calls and a matching saved Document revision.',
  inputSchema: {
    type: 'object',
    properties: {
      operation: { type: 'string', enum: [...OPERATIONS] },
      arguments: {
        type: 'object',
        description:
          'Operation-specific controls only. create accepts title, format and optional theme; code requires title to be a source filename such as example.ts. Do not pass filename, name or slides. inspect accepts documentId. transact accepts documentId, baseVersion, baseDigest and a JSON string in commands. Source replaceSourceText uses find, replacement, expectedMatches; source patchSourceRange uses startCharacter, endCharacter, expectedText, replacement. Never put source range fields on replaceSourceText. DOCX insertParagraph accepts text, optional style and optional afterBlockId, but no clientRef. DOCX insertTable accepts integer rows and columns plus optional afterBlockId, no data or columnCount; inspect new cell paragraph blockIds before filling them with DOCX setTextBody {type,blockId,text}. DOCX replaceAllText accepts find, replacement, expectedMatches and optional blockIds array; it does not accept expectedText or blockId. PPTX replaceText uses text, not replacement; setTextBody uses paragraphs, not text. PPTX insertTextBox requires slideId and EMU geometry; insertSlide creates a new page.'
      }
    },
    required: ['operation', 'arguments']
  },
  async run() {
    throw new Error('Collaboration Office must execute with a sealed invocation');
  }
};

/** The application bootstrap supplies the Cordis scope used for each call. */
export function createCollaborationOfficeTarget(
  options: CollaborationOfficeTargetOptions
): ExecutionTarget {
  return {
    id: 'collaboration-office',
    kind: 'local-trusted',
    trusted: true,
    canExecute(id) {
      return id === COLLABORATION_OFFICE_CAPABILITY;
    },
    describeCapability(id) {
      return id === COLLABORATION_OFFICE_CAPABILITY ? capability : null;
    },
    async execute(
      command: ExecutionCommand,
      runtime?: ExecutionRuntimeContext
    ): Promise<ExecutionReceipt> {
      const base = {
        attemptId: command.attemptId,
        leaseGeneration: command.leaseGeneration
      };
      try {
        if (command.capabilityId !== COLLABORATION_OFFICE_CAPABILITY)
          throw new Error('office_capability_invalid');
        const invocation = command.input['invocation'];
        if (!validInvocation(invocation)) throw new Error('office_invocation_unsealed');
        if (
          invocation.callId !== command.callId ||
          invocation.attemptId !== command.attemptId ||
          invocation.generation !== command.leaseGeneration ||
          invocation.tool?.capabilityVersion !== command.capabilityVersion
        )
          throw new Error('office_invocation_unsealed');
        const reviews = await authorizeCollaboration(options.pool, invocation);
        if (reviews === null) throw new Error('office_collaboration_access_denied');
        const operation = command.input['operation'];
        const args = command.input['arguments'];
        if (typeof operation !== 'string' || !isOfficeOperation(operation))
          throw new Error('office_operation_invalid');
        if (!isRecord(args)) throw new Error('office_arguments_invalid');
        const matching = reviews.filter((review) => review.documentId === args['documentId']);
        if (reviews.length > 0 && operation === 'inspect' && matching.length === 0)
          throw new OfficeServiceError(
            'review_scope_denied',
            'document is outside the selected scope'
          );
        const selected = matching.length > 0 && matching.every(narrowed);
        const hasScopedRead = selected && operation === 'inspect';
        if (selected && !['capabilities', 'inspect', 'transact', 'propose'].includes(operation))
          throw new OfficeServiceError('review_scope_denied', 'operation has no scoped view');
        if (
          hasScopedRead &&
          !['docx', 'code', 'markdown', 'text', 'pptx', 'xlsx', 'pdf'].includes(
            matching[0]?.format ?? ''
          )
        )
          throw new OfficeServiceError(
            'review_scope_denied',
            'selected format has no scoped reader'
          );
        if (
          selected &&
          operation === 'inspect' &&
          (args['targetVersion'] !== undefined ||
            args['sourceSearch'] !== undefined ||
            args['textSearch'] !== undefined)
        )
          throw new OfficeServiceError('review_scope_denied', 'read is outside the selected scope');
        const invokeArgs = { ...args };
        if (hasScopedRead && ['code', 'markdown', 'text'].includes(matching[0]?.format ?? '')) {
          if (
            matching.length !== 1 ||
            !Number.isInteger(matching[0]?.startCharacter) ||
            !Number.isInteger(matching[0]?.endCharacter)
          )
            throw new OfficeServiceError('review_scope_denied', 'source selection is invalid');
          const start = matching[0]!.startCharacter!;
          const end = matching[0]!.endCharacter!;
          const offset = args['sourceOffset'] === undefined ? start : args['sourceOffset'];
          if (!Number.isInteger(offset) || (offset as number) < start || (offset as number) >= end)
            throw new OfficeServiceError(
              'review_scope_denied',
              'source offset is outside the selected scope'
            );
          invokeArgs['sourceOffset'] = offset;
        }
        if (hasScopedRead && matching[0]?.format === 'xlsx')
          invokeArgs['target'] = xlsxReadTarget(matching, args['target']);
        const actor: DocumentActor = {
          tenantId: invocation.principal.tenantId,
          userId: invocation.principal.subjectId
        };
        const key = isMutation(operation)
          ? `office-${documentDigest(Buffer.from(`${invocation.runId}\u0000${invocation.callId}`, 'utf8')).slice(0, 40)}`
          : '';
        const result = await options.invoke(
          {
            actor,
            installationId: `collaboration:${invocation.runId}`,
            callId: invocation.callId,
            turnId: invocation.attemptId,
            source: 'model',
            ...(reviews.length &&
            (isMutation(operation) || (operation === 'inspect' && matching[0]?.format === 'pdf'))
              ? { reviews }
              : {}),
            ...(runtime?.signal ? { signal: runtime.signal } : {})
          },
          operation,
          JSON.stringify(invokeArgs),
          key
        );
        if (!isRecord(result)) throw new Error('office_result_invalid');
        if (
          hasScopedRead &&
          !matching.some(
            (scope) =>
              result['documentId'] === scope.documentId &&
              result['version'] === scope.version &&
              result['digest'] === scope.digest &&
              result['format'] === scope.format
          )
        )
          throw new OfficeServiceError('review_scope_denied', 'selected revision is stale');
        let output = result;
        if (selected) {
          try {
            output = scopedResult(result, matching);
          } catch (error) {
            if (operation === 'inspect') throw error;
            // A mutation may have committed already. Never report it as a
            // failed call merely because its optional scoped view is absent.
            output = Object.fromEntries(
              [
                'documentId',
                'version',
                'digest',
                'format',
                'proposalId',
                'proposalDigest',
                'status'
              ]
                .filter((field) => result[field] !== undefined)
                .map((field) => [field, result[field]])
            );
          }
        }
        return {
          ...base,
          outcome: 'succeeded',
          output: {
            ...output,
            cordisScope: { plugin: 'keeco-office', loaded: true, release: 'confirmed' }
          },
          effectReport: {
            sideEffect: capability.sideEffectForInput!(command.input),
            completed: true
          }
        };
      } catch (cause) {
        const code = safeFailureCode(cause);
        return {
          ...base,
          outcome: 'failed',
          error: { code, message: code },
          effectReport: {
            sideEffect: capability.sideEffectForInput!(command.input),
            completed: false
          }
        };
      }
    }
  };
}
