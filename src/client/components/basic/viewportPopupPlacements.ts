/** Keep menus readable when their anchor is partly outside a panned canvas. */
const overflow = { adjustX: true, adjustY: true, shiftX: true, shiftY: true };
export const viewportPopupPlacements = {
  bottomLeft: {
    points: ['tl', 'bl'],
    offset: [0, 4],
    overflow,
    htmlRegion: 'visible' as const,
    dynamicInset: true
  },
  bottomRight: {
    points: ['tr', 'br'],
    offset: [0, 4],
    overflow,
    htmlRegion: 'visible' as const,
    dynamicInset: true
  },
  topLeft: {
    points: ['bl', 'tl'],
    offset: [0, -4],
    overflow,
    htmlRegion: 'visible' as const,
    dynamicInset: true
  },
  topRight: {
    points: ['br', 'tr'],
    offset: [0, -4],
    overflow,
    htmlRegion: 'visible' as const,
    dynamicInset: true
  }
};
