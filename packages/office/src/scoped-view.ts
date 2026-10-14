import { OfficeServiceError } from './errors.js';
import { xlsxScopeContainsCell, type ReviewScope } from './review-scope.js';
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function scopedOfficeMetadata(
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
    if ([...ids].some((id) => !blocks.some((block) => isRecord(block) && block['blockId'] === id)))
      throw new OfficeServiceError('review_scope_denied', 'selected paragraph was not returned');
    const selected = blocks.filter(
      (block) =>
        isRecord(block) &&
        (ids.has(block['blockId'] as string) ||
          (block['type'] === 'cell' && ids.has(block['table'] as string)))
    );
    if (!selected.length)
      throw new OfficeServiceError('review_scope_denied', 'selected paragraph was not returned');
    return {
      kind: 'docx',
      partial: true,
      blocks: selected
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
      const elements = wholeSlide
        ? rawSlide['elements']
        : rawSlide['elements'].filter(
            (element: unknown) =>
              isRecord(element) &&
              matching.some((scope) => scope.elementId === element['elementId'])
          );
      if (
        matching.some(
          (scope) =>
            scope.elementId &&
            !elements.some(
              (element: unknown) => isRecord(element) && element['elementId'] === scope.elementId
            )
        )
      )
        throw new OfficeServiceError('review_scope_denied', 'selected object was not returned');
      return [
        {
          slideId: rawSlide['slideId'],
          ...(wholeSlide && typeof rawSlide['notes'] === 'string'
            ? { notes: rawSlide['notes'] }
            : {}),
          elements
        }
      ];
    });
    if (
      !slides.length ||
      scopes.some((scope) => !slides.some((slide) => slide.slideId === scope.slideId))
    )
      throw new OfficeServiceError('review_scope_denied', 'selected slide was not returned');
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
