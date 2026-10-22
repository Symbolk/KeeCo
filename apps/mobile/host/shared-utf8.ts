/**
 * Shared UTF-8 encoder for the trusted bundle (phase 3, 2026-10-22).
 *
 * JSC (and other bare trusted runtimes) ship no TextEncoder. The portable
 * SQLite driver measures statement byte-length with UTF-8, and identity
 * hashes are defined over UTF-8 bytes, so the trusted bundle carries ONE
 * tested implementation and installs it as `globalThis.TextEncoder` when (and
 * only when) the runtime lacks one — native environments that already provide
 * a conforming TextEncoder keep theirs. It must behave exactly like the
 * WHATWG TextEncoder, including lone-surrogate replacement with U+FFFD, which
 * the bare-engine test asserts against Node's own TextEncoder.
 */

const REPLACEMENT = 0xfffd;

/** UTF-8 encode with WHATWG TextEncoder semantics (lone surrogates → U+FFFD). */
export function encodeUtf8(text: string): Uint8Array {
  // Worst case: every code unit expands to 3 bytes (4-byte sequences come
  // from surrogate pairs, which cost 2 units for 4 bytes).
  const out = new Uint8Array(text.length * 3);
  let length = 0;
  for (let index = 0; index < text.length; index += 1) {
    let codePoint = text.charCodeAt(index);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
      const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        codePoint = REPLACEMENT;
      }
    } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
      codePoint = REPLACEMENT;
    }
    if (codePoint <= 0x7f) {
      out[length++] = codePoint;
    } else if (codePoint <= 0x7ff) {
      out[length++] = 0xc0 | (codePoint >> 6);
      out[length++] = 0x80 | (codePoint & 0x3f);
    } else if (codePoint <= 0xffff) {
      out[length++] = 0xe0 | (codePoint >> 12);
      out[length++] = 0x80 | ((codePoint >> 6) & 0x3f);
      out[length++] = 0x80 | (codePoint & 0x3f);
    } else {
      out[length++] = 0xf0 | (codePoint >> 18);
      out[length++] = 0x80 | ((codePoint >> 12) & 0x3f);
      out[length++] = 0x80 | ((codePoint >> 6) & 0x3f);
      out[length++] = 0x80 | (codePoint & 0x3f);
    }
  }
  return out.subarray(0, length);
}

/**
 * Minimal conforming TextEncoder surface over `encodeUtf8`. Like the WHATWG
 * encoder, `encode` accepts ANY input and converts it to a string first
 * (`null` → `"null"`, numbers → their string form, …); `undefined` uses the
 * empty-string default. `encodeInto` is deliberately NOT claimed.
 */
export class SharedTextEncoder {
  readonly encoding = 'utf-8';
  encode(input: unknown = ''): Uint8Array {
    return encodeUtf8(
      input === undefined ? '' : typeof input === 'string' ? input : String(input)
    );
  }
}

/**
 * NO TextDecoder is installed here (R1B): a lossy partial decoder as a realm
 * GLOBAL would silently corrupt later consumers (provider SSE streaming uses
 * `{stream:true}` and ArrayBuffer inputs this bundle cannot honor). Bare-
 * realm DECODE needs are served by the NARROW port
 * `@keeco/contracts/utf8` (`decodeUtf8Bytes`), which refuses everything
 * outside its exact shape and is never installed on `globalThis`.
 */

/**
 * Installs the shared encoder as `globalThis.TextEncoder` only when the
 * runtime has none. Evaluated at the TOP of the trusted bundle (before any
 * module that touches UTF-8), so later `new TextEncoder()` calls inside the
 * closure resolve to a conforming implementation everywhere.
 */
export function installSharedUtf8(): boolean {
  const holder = globalThis as { TextEncoder?: unknown };
  if (typeof holder.TextEncoder === 'function') return false;
  holder.TextEncoder = SharedTextEncoder;
  return true;
}

// Side effect of importing this module: the trusted bundle's FIRST import is
// `./shared-utf8.js`, so the encoder exists before any dependent module runs.
installSharedUtf8();
