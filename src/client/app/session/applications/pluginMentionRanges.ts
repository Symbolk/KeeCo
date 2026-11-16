/** Match only complete mentions of already-bound plugins, never an email or a longer handle. */
export function pluginMentionRanges(text: string, names: readonly string[]) {
  const ranges: { start: number; end: number; index: number }[] = [];
  const ordered = names
    .map((name, index) => ({ name, index }))
    .sort((a, b) => b.name.length - a.name.length);
  for (const { name, index } of ordered) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matcher = new RegExp('(^|\\s)@' + escaped + '(?=$|\\s|[，。！？、；：,!?;:])', 'giu');
    for (const match of text.matchAll(matcher)) {
      const start = match.index + match[1]!.length;
      const end = match.index + match[0].length;
      if (ranges.some((range) => start < range.end && range.start < end)) continue;
      ranges.push({ start, end, index });
      break;
    }
  }
  return ranges.sort((a, b) => a.start - b.start);
}
