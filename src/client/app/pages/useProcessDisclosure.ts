import { useLayoutEffect, type RefObject } from 'react';

/** First line when settled, latest line while streaming — DeepSeek Think row. */
export function processLineSummary(text: string, streaming: boolean): string {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return '';
  return streaming ? lines[lines.length - 1]! : lines[0]!;
}

/** Collapsed streaming Think row follows the live line; settlement resets left. */
export function useThinkTailScroll(
  ref: RefObject<HTMLElement | null>,
  streaming: boolean,
  text: string
): void {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.scrollLeft = streaming ? Math.max(0, node.scrollWidth - node.clientWidth) : 0;
  }, [ref, streaming, text]);
}
