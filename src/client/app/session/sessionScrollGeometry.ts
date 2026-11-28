/** Timeline rounds and their questions follow document order. Find the first
 * edge after the viewport boundary without measuring every earlier message. */
export function firstTimelineEdgeAfter(
  elements: ArrayLike<HTMLElement>,
  boundary: number,
  edge: 'top' | 'bottom'
): number {
  let start = 0;
  let end = elements.length;
  while (start < end) {
    const index = (start + end) >>> 1;
    if (elements[index]!.getBoundingClientRect()[edge] <= boundary) start = index + 1;
    else end = index;
  }
  return start;
}
