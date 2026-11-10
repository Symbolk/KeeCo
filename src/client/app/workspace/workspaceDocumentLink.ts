const stateKey = 'keecoWorkspaceDocumentLink';

/** Navigation-entry bookkeeping, never resource authority or draft text.
 * A provider remount must not replay the same URL over a later tab choice. */
export function consumedWorkspaceDocumentLink(link: string): boolean {
  try {
    return window.history.state?.[stateKey] === link;
  } catch {
    return false;
  }
}

export function consumeWorkspaceDocumentLink(link: string) {
  try {
    const state: unknown = window.history.state;
    if (state !== null && (typeof state !== 'object' || Array.isArray(state))) return;
    window.history.replaceState({ ...state, [stateKey]: link }, '');
  } catch {
    // The mounted caller also keeps an in-memory receipt when history is restricted.
  }
}
