import {
  isZeroPdfRegion,
  validGrant,
  validId,
  validPdfRegion,
  type DocumentGrant,
  type DocumentRevision,
  type PdfRegion
} from '@keeco/document';

/**
 * Human review scopes (P14-5b), ported from runtime/review_scope.go. A scope
 * is supplied by the trusted host from its sealed user request — never from a
 * model's tool arguments — and can only narrow normal actor access.
 */

export interface ReviewScope {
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
  return validGrant(grant);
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
  switch (operation) {
    case 'capabilities':
      return true;
    case 'inspect': {
      if (matching.some((scope) => scope.format === 'pdf'))
        return resolvePdfReviewTarget(matching, documentId, target) !== undefined;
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
  commands: Array<ScopedCommand>
): ReviewScope[] {
  const covered: ReviewScope[] = [];
  for (const scope of scopes) {
    if (scope.documentId !== documentId) continue;
    if (commands.some((command) => scopeAuthorizeCommand(scope, 'transact', command)))
      covered.push(scope);
  }
  return covered;
}
