import {
  isZeroPdfRegion,
  validGrant,
  validId,
  validPdfRegion,
  type DocumentGrant,
  type DocumentRevision,
  type PdfRegion
} from '@keeco/document';
import { documentScopeIntentsCompatible } from '@keeco/contracts';

/**
 * Human review scopes (P14-5b), ported from runtime/review_scope.go. A scope
 * is supplied by the trusted host from its sealed user request — never from a
 * model's tool arguments — and can only narrow normal actor access.
 */

export interface ReviewScope {
  snapshotId?: string;
  savedDigest?: string;
  draftSequence?: number;
  /** Sealed by the host per reference, never accepted from model arguments. */
  intent?: 'analysis' | 'direct' | 'preview';
  /** Exact human note revisions that produced this proposal. */
  reviewAnnotations?: { id: string; updatedAt: string }[];
  documentId: string;
  version: number;
  digest: string;
  format: string;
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
}

export function reviewScopeValid(scope: ReviewScope): boolean {
  // Same per-format narrowing as the Document grant: a review scope is a
  // DocumentGrant sealed for one exact version.
  const grant: DocumentGrant = {
    documentId: scope.documentId,
    version: scope.version,
    digest: scope.digest,
    format: scope.format,
    slideId: scope.slideId ?? '',
    elementId: scope.elementId ?? '',
    blockId: scope.blockId ?? '',
    sheetId: scope.sheetId ?? '',
    cell: scope.cell ?? '',
    range: scope.range ?? '',
    startCharacter: scope.startCharacter ?? 0,
    endCharacter: scope.endCharacter ?? 0,
    page: scope.page ?? 0,
    region: scope.region ?? {
      coordinateSpace: '',
      xMinPt: 0,
      yMinPt: 0,
      xMaxPt: 0,
      yMaxPt: 0
    },
    annotationId: scope.annotationId ?? ''
  };
  return (
    (scope.snapshotId === undefined ||
      (/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        scope.snapshotId
      ) &&
        /^[a-f0-9]{64}$/.test(scope.savedDigest ?? '') &&
        Number.isSafeInteger(scope.draftSequence) &&
        (scope.draftSequence ?? -1) >= 0 &&
        scope.intent !== 'direct')) &&
    (scope.intent === undefined || ['analysis', 'direct', 'preview'].includes(scope.intent)) &&
    validGrant(grant) &&
    (scope.format !== 'xlsx' || !scope.cell || xlsxCellPosition(scope.cell) !== null)
  );
}

/** Ambiguous overlapping intents must be resolved by the human, not by
 * choosing the most permissive grant. Distinct files/ranges remain independent. */
export function reviewScopeIntentsCompatible(scopes: readonly ReviewScope[]): boolean {
  return documentScopeIntentsCompatible(scopes);
}

export function xlsxCellPosition(cell: string): { row: number; column: number } | null {
  const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(cell);
  if (!match) return null;
  let column = 0;
  for (const letter of match[1]!) column = column * 26 + letter.charCodeAt(0) - 64;
  const row = Number(match[2]);
  return column <= 16_384 && row <= 1_048_576 ? { row, column } : null;
}

export function xlsxRangeBounds(
  range: string
): { top: number; left: number; bottom: number; right: number } | null {
  const [first, last, extra] = range.split(':');
  if (!first || extra !== undefined) return null;
  const start = xlsxCellPosition(first);
  const end = xlsxCellPosition(last ?? first);
  if (!start || !end || start.row > end.row || start.column > end.column) return null;
  return { top: start.row, left: start.column, bottom: end.row, right: end.column };
}

export function xlsxScopeContainsCell(scope: ReviewScope, sheetId: string, cell: string): boolean {
  if (scope.format !== 'xlsx' || (scope.sheetId && scope.sheetId !== sheetId)) return false;
  const position = xlsxCellPosition(cell);
  if (!position) return false;
  if (scope.cell) return scope.cell === cell;
  if (!scope.range) return true;
  const bounds = xlsxRangeBounds(scope.range);
  return Boolean(
    bounds &&
    position.row >= bounds.top &&
    position.row <= bounds.bottom &&
    position.column >= bounds.left &&
    position.column <= bounds.right
  );
}

export function scopeMatchesRevision(scope: ReviewScope, document: DocumentRevision): boolean {
  return (
    scope.documentId === document.id &&
    scope.version === document.version &&
    scope.digest === document.digest
  );
}

export function scopeCoversRevision(scope: ReviewScope, document: DocumentRevision): boolean {
  // A sealed scope authorizes the exact reviewed version only; historical
  // content never becomes readable through a review grant.
  return scopeMatchesRevision(scope, document);
}

const PPTX_ELEMENT_COMMANDS = new Set([
  'setTextBody',
  'replaceText',
  'replaceTextRange',
  'setElementStyle',
  'setParagraphProps',
  'setTransform',
  'deleteElement',
  'setTableCell',
  'setChartData'
]);

export interface ScopedCommand {
  type: string;
  slideId?: string;
  elementId?: string;
  blockId?: string;
  blockIds?: string[];
  sheetId?: string;
  cell?: string;
  range?: string;
  startCharacter?: number;
  endCharacter?: number;
}

export interface PdfInspectTarget {
  page: number;
  region?: PdfRegion;
  annotationId?: string;
}

/** undefined means malformed, null means an intentionally unscoped read. */
export function parsePdfInspectTarget(raw: unknown): PdfInspectTarget | null | undefined {
  if (raw === undefined) return null;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (
    Object.keys(value).some((key) => !['page', 'region', 'annotationId'].includes(key)) ||
    !Number.isInteger(value['page']) ||
    (value['page'] as number) < 1 ||
    (value['page'] as number) > 1_000
  )
    return undefined;
  const annotationId = value['annotationId'];
  if (annotationId !== undefined && (typeof annotationId !== 'string' || !validId(annotationId)))
    return undefined;
  const region = value['region'];
  if (
    region !== undefined &&
    (typeof region !== 'object' ||
      region === null ||
      Array.isArray(region) ||
      Object.keys(region).some(
        (key) => !['coordinateSpace', 'xMinPt', 'yMinPt', 'xMaxPt', 'yMaxPt'].includes(key)
      ) ||
      !validPdfRegion(region as PdfRegion))
  )
    return undefined;
  if (annotationId !== undefined && region !== undefined) return undefined;
  return {
    page: value['page'] as number,
    ...(region !== undefined ? { region: region as PdfRegion } : {}),
    ...(annotationId !== undefined ? { annotationId } : {})
  };
}

/** Return the exact selected PDF read, never a whole-document fallback. */
export function resolvePdfReviewTarget(
  scopes: readonly ReviewScope[],
  documentId: string,
  raw: unknown
): PdfInspectTarget | null | undefined {
  const requested = parsePdfInspectTarget(raw);
  if (requested === undefined) return undefined;
  const matching = scopes.filter(
    (scope) => scope.documentId === documentId && scope.format === 'pdf'
  );
  if (requested === null) {
    const scope = matching[0];
    if (!scope) return undefined;
    if (!scope.page) return null;
    if (scope.page > 1_000) return undefined;
    return {
      page: scope.page,
      ...(scope.region && !isZeroPdfRegion(scope.region) ? { region: scope.region } : {}),
      ...(scope.annotationId ? { annotationId: scope.annotationId } : {})
    };
  }
  return matching.some((scope) => {
    if (scope.page && scope.page !== requested.page) return false;
    if (scope.annotationId && scope.annotationId !== requested.annotationId) return false;
    if (scope.region && !isZeroPdfRegion(scope.region)) {
      if (!requested.region) return false;
      if (
        scope.region.coordinateSpace !== requested.region.coordinateSpace ||
        scope.region.xMinPt !== requested.region.xMinPt ||
        scope.region.yMinPt !== requested.region.yMinPt ||
        scope.region.xMaxPt !== requested.region.xMaxPt ||
        scope.region.yMaxPt !== requested.region.yMaxPt
      )
        return false;
    }
    return true;
  })
    ? requested
    : undefined;
}

/** Legacy ReviewScope.authorize for one command (pptx narrowing shown; other
 *  formats refine when their engines land in P14-5c). */
export function scopeAuthorizeCommand(
  scope: ReviewScope,
  operation: string,
  command: ScopedCommand
): boolean {
  if (operation === 'capabilities') return true;
  switch (operation) {
    case 'inspect':
    case 'render':
    case 'listproposals':
      return true;
    case 'propose':
    case 'transact':
      break;
    default:
      return false;
  }
  if (scope.intent === 'analysis') return false;
  if (operation === 'transact' && scope.intent === 'preview') return false;
  // Normalize to the legacy Go zero-value ('') semantics: optional scope
  // fields arrive as undefined when unset.
  const scopeSlideId = scope.slideId ?? '';
  const scopeElementId = scope.elementId ?? '';
  if (scope.format === 'pptx') {
    if (command.type === 'replaceAllText') {
      if (scopeSlideId !== '' && command.slideId !== scopeSlideId) return false;
      if (scopeElementId !== '' && command.elementId !== scopeElementId) return false;
      return true;
    }
    if (scopeSlideId !== '' && (command.elementId ?? '') === '' && command.slideId !== scopeSlideId)
      return false;
    if (scopeElementId !== '') {
      return command.elementId === scopeElementId && PPTX_ELEMENT_COMMANDS.has(command.type);
    }
    return true;
  }
  if (scope.format === 'docx') {
    const blockId = scope.blockId ?? '';
    if (blockId === '') return true;
    if (command.type === 'replaceAllText')
      return (
        Array.isArray(command.blockIds) &&
        command.blockIds.length === 1 &&
        command.blockIds[0] === blockId
      );
    return (
      command.blockId === blockId &&
      [
        'setTextBody',
        'replaceTextRange',
        'setParagraphStyle',
        'setRunStyle',
        'deleteParagraph'
      ].includes(command.type)
    );
  }
  if (scope.format === 'code' || scope.format === 'markdown' || scope.format === 'text') {
    return (
      command.type === 'patchSourceRange' &&
      Number.isInteger(command.startCharacter) &&
      Number.isInteger(command.endCharacter) &&
      command.startCharacter! >= (scope.startCharacter ?? 0) &&
      command.endCharacter! <= (scope.endCharacter ?? 0) &&
      command.endCharacter! >= command.startCharacter!
    );
  }
  if (scope.format === 'xlsx') {
    if (!scope.sheetId) return true;
    if (command.sheetId !== scope.sheetId) return false;
    if (!scope.cell && !scope.range) return true;
    if (command.type === 'setTableCell' || command.type === 'setCellFormula')
      return Boolean(command.cell && xlsxScopeContainsCell(scope, command.sheetId, command.cell));
    if (command.type !== 'setRangeValues' || !command.range) return false;
    const target = xlsxRangeBounds(command.range);
    const selected = xlsxRangeBounds(scope.range ?? scope.cell ?? '');
    return Boolean(
      target &&
      selected &&
      target.top >= selected.top &&
      target.left >= selected.left &&
      target.bottom <= selected.bottom &&
      target.right <= selected.right
    );
  }
  // Formats whose engines are pending P14-5c keep the seam; nothing passes.
  return false;
}

/** Legacy reviewScopeSet.authorize for the whole invocation. PPTX narrowing
 *  shown; other formats refine when their engines land in P14-5c. */
export function scopesAuthorize(
  scopes: readonly ReviewScope[],
  documentId: string,
  operation: string,
  commands: Array<ScopedCommand>,
  target?: Record<string, unknown>,
  slideId?: string
): boolean {
  const matching = scopes.filter((scope) => scope.documentId === documentId);
  if (matching.length === 0) return false;
  if (
    (operation === 'transact' || operation === 'propose') &&
    !reviewScopeIntentsCompatible(matching)
  )
    return false;
  switch (operation) {
    case 'capabilities':
      return true;
    case 'inspect': {
      if (matching.some((scope) => scope.format === 'pdf'))
        return resolvePdfReviewTarget(matching, documentId, target) !== undefined;
      if (matching.some((scope) => scope.format === 'xlsx')) {
        if (!target) return true;
        const sheetId = target['sheetId'];
        return (
          typeof sheetId === 'string' &&
          matching.some(
            (scope) => scope.format === 'xlsx' && (!scope.sheetId || scope.sheetId === sheetId)
          )
        );
      }
      // Legacy readTarget: a whole-deck scope sees any target; a narrowed
      // scope must exactly own the requested slide/element.
      if (!target) return matching.some((scope) => scope.format !== 'docx' || !scope.blockId);
      const targetSlide = typeof target.slideId === 'string' ? target.slideId : '';
      const targetElement = typeof target.elementId === 'string' ? target.elementId : '';
      return matching.some(
        (scope) =>
          (scope.format === 'pptx' &&
            ((scope.slideId ?? '') === '' || (scope.slideId ?? '') === targetSlide) &&
            ((scope.elementId ?? '') === '' || (scope.elementId ?? '') === targetElement)) ||
          (scope.format === 'docx' &&
            typeof target['blockId'] === 'string' &&
            ((scope.blockId ?? '') === '' || scope.blockId === target['blockId']))
      );
    }
    case 'render':
      return matching.some(
        (scope) =>
          (scope.format === 'pptx' &&
            ((scope.slideId ?? '') === '' || (slideId !== '' && scope.slideId === slideId))) ||
          (scope.format === 'docx' && !scope.blockId)
      );
    case 'listproposals':
      return true;
    case 'propose':
    case 'transact':
      break;
    default:
      return false;
  }
  if (commands.length === 0 || commands.length > 100) return false;
  return commands.every((command) =>
    matching.some((scope) => scopeAuthorizeCommand(scope, operation, command))
  );
}

/** Legacy reviewScopeSet.canListProposal. */
export function scopeCanListProposal(
  scopes: readonly ReviewScope[],
  documentId: string,
  proposalScopes: readonly ReviewScope[]
): boolean {
  const matching = scopes.filter((scope) => scope.documentId === documentId);
  const unscoped = (scope: ReviewScope): boolean =>
    !scope.slideId &&
    !scope.elementId &&
    !scope.blockId &&
    !scope.sheetId &&
    !scope.cell &&
    !scope.range &&
    !scope.startCharacter &&
    !scope.endCharacter &&
    !scope.page &&
    !scope.annotationId;
  if (matching.some(unscoped)) return true;
  if (proposalScopes.length === 0) return false;
  return proposalScopes.every((proposal) =>
    matching.some((scope) => JSON.stringify(scope) === JSON.stringify(proposal))
  );
}

/** The ordered subset of scopes that actually covered at least one command of
 *  an approved batch (legacy authorizeDocumentCoverage covered map). */
export function coveredScopes(
  scopes: readonly ReviewScope[],
  documentId: string,
  commands: Array<ScopedCommand>,
  operation = 'transact'
): ReviewScope[] {
  const covered: ReviewScope[] = [];
  for (const scope of scopes) {
    if (scope.documentId !== documentId) continue;
    if (commands.some((command) => scopeAuthorizeCommand(scope, operation, command)))
      covered.push(scope);
  }
  return covered;
}
