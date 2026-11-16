import type { ModelToolSpec } from '@keeco/agent-runtime';

/** Deterministic keyword search over the authorized catalog; no model call or side effects. */
export function searchToolCatalog(
  tools: readonly ModelToolSpec[],
  input: { query?: string; names?: string[]; limit?: number }
): { toolDiscovery: 'search-v1'; loadedTools: string[]; hasMore: boolean } {
  const limit = input.limit ?? 5;
  if (input.names) {
    const allowed = new Set(tools.map((tool) => tool.id));
    if (input.names.some((name) => !allowed.has(name)))
      throw new Error('Only tools currently available for this run can be discovered.');
    return { toolDiscovery: 'search-v1', loadedTools: [...new Set(input.names)], hasMore: false };
  }
  const terms = [...new Set((input.query ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  // Natural Chinese requests have no spaces; match purpose bigrams as well as exact words.
  for (const phrase of (input.query ?? '').match(/[\p{Script=Han}]{2,}/gu) ?? []) {
    for (let i = 0; i < phrase.length - 1; i++) {
      const term = phrase.slice(i, i + 2);
      if (!terms.includes(term)) terms.push(term);
    }
  }
  const ranked = tools
    .map((tool, index) => {
      const name = tool.id.toLowerCase();
      const description = (tool.description ?? '').toLowerCase();
      const schema = JSON.stringify(tool.inputSchema ?? {}).toLowerCase();
      const score = terms.reduce(
        (total, term) =>
          total +
          (name.includes(term) ? 8 : 0) +
          (description.includes(term) ? 2 : 0) +
          (schema.includes(term) ? 1 : 0),
        0
      );
      return { id: tool.id, score, index };
    })
    .filter((tool) => tool.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // A fully named operation needs only its own schema. Broad keywords and
  // explicit result counts keep the normal ranked search and its fallback.
  const query = input.query?.trim().toLowerCase();
  const exact =
    input.limit === undefined && query
      ? ranked.filter(
          ({ id }) => id.toLowerCase() === query || id.toLowerCase().split('.').at(-1) === query
        )
      : [];
  if (exact.length === 1)
    return { toolDiscovery: 'search-v1', loadedTools: [exact[0]!.id], hasMore: ranked.length > 1 };
  return {
    toolDiscovery: 'search-v1',
    loadedTools: ranked.slice(0, limit).map((tool) => tool.id),
    hasMore: ranked.length > limit
  };
}
