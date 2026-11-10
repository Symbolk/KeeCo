export interface CollaborationAvatarTone {
  color: string;
  background: string;
}

export const DEFAULT_COLLABORATION_AVATAR_TONE: CollaborationAvatarTone = {
  color: '#b45309',
  background: '#fde68a'
};

/** Same collaboration always keeps the same generated pair; empty seed keeps the original amber. */
export function collaborationAvatarTone(seed?: string | null): CollaborationAvatarTone {
  const normalized = seed?.trim() ?? '';
  if (!normalized) return DEFAULT_COLLABORATION_AVATAR_TONE;

  const hash = fnv1a(normalized);
  const hue = hash % 360;
  const satShift = (hash >>> 9) % 11;
  const yellow = hue >= 42 && hue <= 78;

  return {
    color: hsl(hue, 62 + satShift, yellow ? 32 : 36),
    background: hsl(hue, 70 + (satShift % 8), yellow ? 82 : 86)
  };
}

function fnv1a(value: string): number {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hsl(hue: number, saturation: number, lightness: number): string {
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}
