/** Quantities are decimal strings; monetary calculations never use floating point. */
export interface ModelUnitUsage {
  unit: 'request' | 'image' | 'character' | 'audio-second' | 'video-second' | 'search-unit';
  quantity: string;
}
