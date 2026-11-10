export const HOME_CONTINUATION_FALLBACK_CARD_HEIGHT = 104;
export const HOME_CONTINUATION_FALLBACK_GAP = 14;
export const HOME_CONTINUATION_UNMEASURED_CAPACITY = 6;

export function parseCssGridColumnCount(template: string): number {
  const value = template.trim();
  if (!value || value === 'none') return 3;
  const repeat = /^repeat\(\s*(\d+)\s*,/i.exec(value);
  if (repeat) return Math.max(1, Number(repeat[1]));
  let count = 0;
  let depth = 0;
  let inToken = false;
  for (const char of value) {
    if (char === '(') {
      depth += 1;
      inToken = true;
      continue;
    }
    if (char === ')') {
      depth = Math.max(0, depth - 1);
      inToken = true;
      continue;
    }
    if (char === ' ' && depth === 0) {
      if (inToken) count += 1;
      inToken = false;
      continue;
    }
    inToken = true;
  }
  if (inToken) count += 1;
  return Math.max(1, count);
}

export function countFittingHomeContinuationItems({
  availableHeight,
  cardHeight,
  gap,
  columns
}: {
  availableHeight: number;
  cardHeight: number;
  gap: number;
  columns: number;
}): number {
  if (columns < 1 || cardHeight <= 0 || availableHeight < cardHeight) return 0;
  const stride = cardHeight + Math.max(0, gap);
  return Math.floor((availableHeight + Math.max(0, gap)) / stride) * columns;
}

export function measureHomeContinuationCapacity(section: HTMLElement): number | null {
  const header = section.querySelector('header');
  const grid = section.querySelector<HTMLElement>('.collaboration-home-task-grid');
  const headerGap = header ? parseFloat(getComputedStyle(header).marginBottom) || 0 : 0;
  const availableHeight = grid
    ? grid.clientHeight
    : Math.max(0, section.clientHeight - (header?.getBoundingClientRect().height ?? 0) - headerGap);
  if (availableHeight <= 0) return null;
  const style = grid ? getComputedStyle(grid) : undefined;
  const columns = parseCssGridColumnCount(style?.gridTemplateColumns ?? '');
  const gap = parseFloat(style?.rowGap || style?.gap || '') || HOME_CONTINUATION_FALLBACK_GAP;
  const measuredCardHeight =
    grid?.querySelector<HTMLElement>('.collaboration-home-task')?.getBoundingClientRect().height ??
    0;
  const cardHeight =
    measuredCardHeight > 0 ? measuredCardHeight : HOME_CONTINUATION_FALLBACK_CARD_HEIGHT;
  return countFittingHomeContinuationItems({
    availableHeight,
    cardHeight,
    gap,
    columns
  });
}
