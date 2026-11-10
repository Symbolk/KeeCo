/**
 * Narrow pure base64 codec (phase 5d, 2026-10-23).
 *
 * Standard-alphabet encode/decode without a Node `Buffer`, for provider
 * adapter paths (inline audio parts) that previously called
 * `Buffer.from(text, 'base64')` / `buffer.toString('base64')`. Decode follows
 * Node's LENIENT rules so byte output is identical: BOTH the standard and the
 * URL-safe alphabets are accepted (mixed, exactly like Node), characters
 * outside them are skipped, the FIRST `=` terminates the input (Node never
 * resumes after padding — `Zg==AAAA` decodes to just `f`), and a trailing
 * partial group yields the bytes its leading 6-bit units fully determine
 * (2 units → 1 byte, 3 units → 2 bytes; 1 trailing unit determines nothing
 * and is dropped). Encode always emits standard padding.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const UNIT_VALUES = new Int16Array(128).fill(-1);
for (let index = 0; index < ALPHABET.length; index += 1)
  UNIT_VALUES[ALPHABET.charCodeAt(index)] = index;
// Node's base64 decoder accepts the URL-safe alphabet interchangeably.
UNIT_VALUES['-'.charCodeAt(0)] = 62;
UNIT_VALUES['_'.charCodeAt(0)] = 63;

export function decodeBase64Text(text: string): Uint8Array {
  const units: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 0x3d) break; // '=' — Node stops decoding at the first padding
    if (code >= 128) continue;
    const value = UNIT_VALUES[code]!;
    if (value >= 0) units.push(value);
  }
  const fullGroups = Math.floor(units.length / 4);
  const trailing = units.length % 4;
  const out = new Uint8Array(fullGroups * 3 + (trailing === 2 ? 1 : trailing === 3 ? 2 : 0));
  let offset = 0;
  const emit = (a: number, b: number, c: number, d: number): void => {
    out[offset++] = (a << 2) | (b >> 4);
    if (c >= 0) out[offset++] = (b << 4) | (c >> 2);
    if (d >= 0) out[offset++] = (c << 6) | d;
  };
  let group = 0;
  while (group < fullGroups) {
    const base = group * 4;
    emit(units[base]!, units[base + 1]!, units[base + 2]!, units[base + 3]!);
    group += 1;
  }
  if (trailing === 2) emit(units[group * 4]!, units[group * 4 + 1]!, -1, -1);
  else if (trailing === 3)
    emit(units[group * 4]!, units[group * 4 + 1]!, units[group * 4 + 2]!, -1);
  return out;
}

export function encodeBase64Text(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index]!;
    const b1 = index + 1 < bytes.length ? bytes[index + 1]! : null;
    const b2 = index + 2 < bytes.length ? bytes[index + 2]! : null;
    out += ALPHABET[b0 >> 2];
    out += ALPHABET[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === null ? '=' : ALPHABET[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === null ? '=' : ALPHABET[b2 & 0x3f];
  }
  return out;
}
