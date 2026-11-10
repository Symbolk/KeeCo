/** A model recommendation opens an editable draft, never an automatic submission. */
export function readContinuationSummary(hash: string): string | undefined {
  if (!hash.startsWith('#continue=')) return undefined;
  try {
    const text = decodeURIComponent(hash.slice('#continue='.length));
    return text.trim() && text.length <= 2000 ? text : undefined;
  } catch {
    return undefined;
  }
}
