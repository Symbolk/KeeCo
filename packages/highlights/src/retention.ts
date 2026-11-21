import type { HighlightView } from '@keeco/contracts';

/** Normalized source facts. PG migrations snapshot this clause; the contract checks the installed function. */
export const memoryWithdrawalRule =
  'SELECT deleted OR NOT (unchanged OR contains_old) FROM content_change';

/** The only display content retained after withdrawal. Identity, scope and preferences survive. */
export function withdrawnHighlightText(title: string) {
  return { title, note: null, excerpt: null, reason: null };
}

export function withdrawnHighlightContent(title: string) {
  return {
    ...withdrawnHighlightText(title),
    occurrence: null,
    evidence: [] as NonNullable<HighlightView['evidence']>,
    excerptDrifted: null,
    canEdit: false
  };
}

export function withdrawHighlightView(view: HighlightView, title: string): HighlightView {
  return {
    ...view,
    ...withdrawnHighlightContent(title),
    source: { ...view.source, available: false, locator: null }
  };
}
