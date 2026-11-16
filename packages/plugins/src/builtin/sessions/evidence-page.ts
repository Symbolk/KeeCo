export const defaultEvidenceCharacters = 4096;

export function evidencePage(
  original: string,
  parameters: Record<string, unknown>,
  invalidRange = 'tool_result_range_invalid'
) {
  const { offset = 0, maxCharacters = defaultEvidenceCharacters } = parameters;
  if (
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof maxCharacters !== 'number' ||
    !Number.isSafeInteger(maxCharacters) ||
    maxCharacters < 1
  )
    throw new Error(invalidRange);
  const content = original.slice(offset, offset + maxCharacters);
  const end = offset + content.length;
  return {
    offset,
    content,
    totalCharacters: original.length,
    nextOffset: end < original.length ? end : null
  };
}

/** Before the 4096-unit default, an omitted limit returned the entire remainder.
 * Only replay that shape for a recorded final page. Callers still compare the
 * reconstructed page and digest against the original authorized material. */
export function recordedEvidenceParameters(parameters: Record<string, unknown>, receipt: unknown) {
  if (
    typeof receipt === 'object' &&
    receipt &&
    'part' in receipt &&
    receipt.part === 'result' &&
    'tool' in receipt &&
    ['office.listtemplates', 'office.listthemes', 'session.office'].includes(
      String(receipt.tool)
    ) &&
    'offset' in receipt &&
    typeof receipt.offset === 'number' &&
    'nextOffset' in receipt &&
    typeof receipt.nextOffset === 'number'
  ) {
    const length = receipt.nextOffset - receipt.offset;
    const requested = parameters.maxCharacters;
    if (
      (requested === undefined && length === 768) ||
      (typeof requested === 'number' && requested > 1536 && length === 1536)
    )
      return { ...parameters, maxCharacters: length };
  }
  if (
    parameters.maxCharacters === undefined &&
    typeof receipt === 'object' &&
    receipt !== null &&
    'nextOffset' in receipt &&
    receipt.nextOffset === null &&
    'content' in receipt &&
    typeof receipt.content === 'string' &&
    receipt.content.length > defaultEvidenceCharacters
  )
    return { ...parameters, maxCharacters: Number.MAX_SAFE_INTEGER };
  return parameters;
}
