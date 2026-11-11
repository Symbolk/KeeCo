/**
 * `suggestions` fence protocol.
 *
 * A model may end a delivered answer with one fenced JSON string array that
 * proposes follow-up requests. The client renders them as guide chips that only
 * prefill the composer; the platform never manufactures suggestions itself.
 */

export const SUGGESTIONS_FENCE_LANGUAGE = 'suggestions';
export const MAX_SUGGESTIONS = 4;
export const MAX_SUGGESTION_CHARACTERS = 60;

export function parseSuggestions(content: string): string[] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_SUGGESTIONS) return undefined;
  const suggestions: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return undefined;
    const text = item.trim().replace(/\s+/gu, ' ');
    if (!text || Array.from(text).length > MAX_SUGGESTION_CHARACTERS) return undefined;
    if (suggestions.includes(text)) return undefined;
    suggestions.push(text);
  }
  return suggestions;
}

const suggestionsFencePattern = /```suggestions[^\n]*\n([\s\S]*?)```/gu;

/** Message text with every valid `suggestions` fence removed; used for copy and references. */
export function stripSuggestions(content: string): string {
  return content
    .replace(suggestionsFencePattern, (raw, body: string) =>
      parseSuggestions(body.trim()) ? '' : raw
    )
    .trimEnd();
}
