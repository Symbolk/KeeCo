import { describe, expect, it, vi } from 'vitest';
import { createClientIdempotencyKey, createClientRandomId } from './idempotency';

describe('createClientIdempotencyKey', () => {
  it('creates request keys without relying on crypto.randomUUID', () => {
    const first = createClientIdempotencyKey('oci-construction');
    const second = createClientIdempotencyKey('oci-construction');

    expect(first).toMatch(/^oci-construction:[0-9a-f]{32}$/);
    expect(second).not.toBe(first);
  });

  it('rejects an empty operation scope', () => {
    expect(() => createClientIdempotencyKey(' ')).toThrow('Idempotency operation is required.');
  });
});

describe('createClientRandomId', () => {
  it('creates unique ids without calling crypto.randomUUID', () => {
    const randomUUID = globalThis.crypto?.randomUUID;
    const spy =
      typeof randomUUID === 'function' ? vi.spyOn(globalThis.crypto, 'randomUUID') : undefined;
    const first = createClientRandomId();
    const second = createClientRandomId();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
    expect(spy?.mock.calls ?? []).toHaveLength(0);
    spy?.mockRestore();
  });
});
