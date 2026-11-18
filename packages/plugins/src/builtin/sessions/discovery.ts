import type { ModelToolSpec } from '@keeco/agent-runtime';

/** Deterministic keyword search over the authorized catalog; no model call or side effects. */
export function searchToolCatalog(
  tools: readonly ModelToolSpec[],
  input: { query?: string; names?: string[]; limit?: number }
): { toolDiscovery: 'catalog-v2'; loadedTools: string[]; hasMore: boolean } {
  const limit = input.limit ?? 5;
  if (input.names) {
    const allowed = new Set(tools.map((tool) => tool.id));
    const names = input.names.map((name) => {
      if (allowed.has(name)) return name;
      if (!name.includes('.')) {
        const matches = tools.filter((tool) => tool.id.endsWith(`.${name}`));
        if (matches.length === 1) return matches[0]!.id;
      }
      throw new Error(
        'Only tools currently available for this run can be discovered. Use query for a purpose or an ambiguous short name.'
      );
    });
    return { toolDiscovery: 'catalog-v2', loadedTools: [...new Set(names)], hasMore: false };
  }
  const terms = [...new Set((input.query ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  // Natural Chinese requests have no spaces; match purpose bigrams as well as exact words.
  for (const phrase of (input.query ?? '').match(/[\p{Script=Han}]{2,}/gu) ?? []) {
    for (let i = 0; i < phrase.length - 1; i++) {
      const term = phrase.slice(i, i + 2);
      if (!terms.includes(term)) terms.push(term);
    }
  }
  const matches = tools
    .map((tool, index) => {
      const name = tool.id.toLowerCase();
      const description = (tool.description ?? '').toLowerCase();
      const schema = JSON.stringify(tool.inputSchema ?? {}).toLowerCase();
      const purposeMatch = terms.some((term) => name.includes(term) || description.includes(term));
      const score = terms.reduce(
        (total, term) =>
          total +
          (name.includes(term) ? 8 : 0) +
          (description.includes(term) ? 2 : 0) +
          (schema.includes(term) ? 1 : 0),
        0
      );
      return { id: tool.id, score, index, purposeMatch };
    })
    .filter((tool) => tool.score > 0);
  // Parameter examples often mention unrelated tools. Use schema-only matches
  // as a fallback, or when the caller explicitly asks for a broader selection.
  const usePurpose = input.limit === undefined && matches.some((tool) => tool.purposeMatch);
  const ranked = matches
    .filter((tool) => !usePurpose || tool.purposeMatch)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // Providers commonly add format or product keywords and a default limit
  // around an operation name. A unique, whole operation token still identifies
  // its schema. Ambiguous names and purpose-only queries retain ranked results.
  const query = input.query?.trim().toLowerCase();
  const exact = ranked.filter(({ id }) => id.toLowerCase() === query);
  const namespaces = new Set(tools.flatMap(({ id }) => id.toLowerCase().split('.').slice(0, -1)));
  const named = exact.length
    ? exact
    : ranked.filter(({ id }) => {
        const suffix = id.toLowerCase().split('.').at(-1)!;
        return (
          suffix === query ||
          (suffix.length >= 5 && !namespaces.has(suffix) && terms.includes(suffix))
        );
      });
  if (named.length === 1)
    return {
      toolDiscovery: 'catalog-v2',
      loadedTools: [named[0]!.id],
      hasMore: matches.length > 1
    };
  return {
    toolDiscovery: 'catalog-v2',
    loadedTools: ranked.slice(0, limit).map((tool) => tool.id),
    hasMore: matches.length > Math.min(limit, ranked.length)
  };
}
