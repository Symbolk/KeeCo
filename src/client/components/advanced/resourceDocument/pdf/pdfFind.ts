/** Case-insensitive, non-overlapping search over Unicode scalars. Offsets use
 * the same scalar basis as the native PDF text index so a match maps directly
 * onto a restorable DOM range; never UTF-16 code units. */
export function pdfFindMatches(
  text: string,
  term: string
): Array<{ startCharacter: number; endCharacter: number }> {
  const needle = [...term];
  if (!needle.length) return [];
  const haystack = [...text];
  const folded = needle.map((symbol) => symbol.toLowerCase());
  const matches: Array<{ startCharacter: number; endCharacter: number }> = [];
  let index = 0;
  while (index + needle.length <= haystack.length) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset]!.toLowerCase() !== folded[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      matches.push({ startCharacter: index, endCharacter: index + needle.length });
      index += needle.length;
    } else index += 1;
  }
  return matches;
}
