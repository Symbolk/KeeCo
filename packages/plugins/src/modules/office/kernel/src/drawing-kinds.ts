/** Drawing presets shared by the Office kernel and browser clients.
 *
 * Keep this module dependency-free so browser consumers can validate the
 * insertable shape set without loading the kernel's Node-capable entrypoint.
 */
export const DRAWING_KINDS = [
  'rect',
  'roundRect',
  'ellipse',
  'diamond',
  'triangle',
  'hexagon',
  'chevron',
  'rightArrow',
  'path',
  'text'
] as const;
