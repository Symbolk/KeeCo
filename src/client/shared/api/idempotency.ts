/**
 * Creates a client request key used only for backend idempotency reservation.
 * Domain resource IDs are always returned by the backend and must never use this value.
 */
export function createClientIdempotencyKey(operation: string) {
  const scope = operation.trim();
  if (!scope) throw new Error('Idempotency operation is required.');
  return `${scope}:${createClientRandomHex(16)}`;
}

/** Client-only nonce. Uses getRandomValues; never crypto.randomUUID. */
export function createClientRandomId() {
  return formatClientUuid(createClientRandomBytes());
}

function createClientRandomBytes() {
  const bytes = new Uint8Array(16);
  fillRandomBytes(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes;
}

function createClientRandomHex(size: number) {
  const bytes = new Uint8Array(size);
  fillRandomBytes(bytes);
  return toHex(bytes);
}

function fillRandomBytes(bytes: Uint8Array<ArrayBuffer>) {
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return;
  }
  const fallback = `${Date.now()}-${Math.random()}`;
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = fallback.charCodeAt(index % fallback.length) ^ index;
  }
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function formatClientUuid(bytes: Uint8Array) {
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
