/**
 * Narrow pure UTF-8 decode port (phase 5b R1B, 2026-10-23).
 *
 * This is a DELIBERATELY NARROW port, not a TextDecoder polyfill: it accepts
 * exactly a `Uint8Array` of complete UTF-8 bytes and returns the decoded
 * string. It claims NONE of the WHATWG TextDecoder surface — no options, no
 * streaming state, no ArrayBuffer/DataView/TypedArray-variety inputs, and no
 * BOM handling. A caller needing those must use the host's real TextDecoder;
 * passing anything outside this port's shape is a caller bug (the signature
 * refuses it statically, and no global is ever installed).
 *
 * Semantics it DOES guarantee, pinned by parity tests:
 *  - identical output to Node's `Buffer.toString('utf8')` (which, like this
 *    port, does NOT strip a leading BOM);
 *  - invalid or truncated sequences decode to U+FFFD following the WHATWG
 *    "maximal subpart" rule — the failing continuation byte is reprocessed
 *    as a potential new sequence start, and a truncated tail yields exactly
 *    one replacement character.
 *
 * Purpose: the sessions store's list-cursor codec previously decoded with
 * `Buffer.from(cursor, 'base64url').toString('utf8')`; this port reproduces
 * those exact bytes without any Node builtin, for the mobile trusted closure.
 */

const REPLACEMENT = 0xfffd;

export function decodeUtf8Bytes(bytes: Uint8Array): string {
  let out = '';
  let codePoint = 0;
  let needed = 0;
  let lower = 0x80;
  let upper = 0xbf;
  const emit = (point: number): void => {
    if (point <= 0xffff) {
      out += String.fromCharCode(point);
    } else {
      point -= 0x10000;
      out += String.fromCharCode(0xd800 + (point >> 10), 0xdc00 + (point & 0x3ff));
    }
  };
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index]!;
    if (needed === 0) {
      if (byte <= 0x7f) {
        emit(byte);
      } else if (byte >= 0xc2 && byte <= 0xdf) {
        needed = 1;
        codePoint = byte & 0x1f;
      } else if (byte >= 0xe0 && byte <= 0xef) {
        needed = 2;
        codePoint = byte & 0x0f;
        lower = byte === 0xe0 ? 0xa0 : 0x80;
        upper = byte === 0xed ? 0x9f : 0xbf;
      } else if (byte >= 0xf0 && byte <= 0xf4) {
        needed = 3;
        codePoint = byte & 0x07;
        lower = byte === 0xf0 ? 0x90 : 0x80;
        upper = byte === 0xf4 ? 0x8f : 0xbf;
      } else {
        emit(REPLACEMENT);
      }
      continue;
    }
    if (byte < lower || byte > upper) {
      // The failing byte may itself start a valid sequence: emit one
      // replacement for the truncated prefix and REPROCESS this byte.
      emit(REPLACEMENT);
      needed = 0;
      lower = 0x80;
      upper = 0xbf;
      index -= 1;
      continue;
    }
    lower = 0x80;
    upper = 0xbf;
    codePoint = (codePoint << 6) | (byte & 0x3f);
    needed -= 1;
    if (needed === 0) emit(codePoint);
  }
  if (needed > 0) emit(REPLACEMENT);
  return out;
}
