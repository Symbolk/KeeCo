import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isEntityId, newEntityId } from '@keeco/ids';

describe('KeeCo entity IDs', () => {
  it('generates canonical, unprefixed UUID v7 values without collisions', () => {
    const ids = Array.from({ length: 1000 }, () => newEntityId());
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(isEntityId(id)).toBe(true);
    }
    expect(ids).toEqual([...ids].sort());
  });

  it('rejects v4, prefixed and malformed values', () => {
    expect(isEntityId(randomUUID())).toBe(false);
    expect(isEntityId(`pp_${newEntityId()}`)).toBe(false);
    expect(isEntityId(newEntityId().toUpperCase())).toBe(false);
    expect(isEntityId('sha256:' + '0'.repeat(64))).toBe(false);
    expect(isEntityId(null)).toBe(false);
  });
});
