/** Reveal the owning task and nested call before locating a search result or decision. */
export function openCollaborationTranscriptDetails(target: HTMLElement): void {
  const parents: HTMLDetailsElement[] = [];
  let current: HTMLDetailsElement | null = target.closest('details');
  while (current) {
    parents.push(current);
    current = current.parentElement?.closest('details') ?? null;
  }
  for (const details of parents.reverse()) details.open = true;
}
