import { describe, expect, it, vi } from 'vitest';
import { isPlainTransportJsonValue } from '../packages/contracts/src/plain-transport-json.js';
import { validateTrustedSettlement } from '../apps/mobile/src/trusted-abi.js';

function accepts(value: unknown, bytes: number) {
  return isPlainTransportJsonValue(value, 0, { nodes: 65_536, maxDepth: 16, bytes });
}

describe('serialized JSON byte admission', () => {
  it('matches the UTF-8 serializer at the exact boundary for ordinary JSON values', () => {
    const controls = Array.from({ length: 32 }, (_, index) => String.fromCharCode(index)).join('');
    const shared = { text: '会议纪要😀\n"\\' };
    const values: unknown[] = [
      null,
      true,
      false,
      0,
      -0,
      0.0000001,
      1e21,
      Number.MIN_VALUE,
      Number.MAX_VALUE,
      '',
      'ASCII',
      '会议纪要',
      'é\u07ff\u0800',
      '😀',
      '\ud800',
      '\udc00',
      '\ud800A\udc00',
      controls,
      '\"\\/\u2028\u2029',
      [],
      {},
      [null, true, 12, '会'],
      { [controls + '😀\ud800']: '中文\udc00', nested: [{ a: false }] },
      { first: shared, second: shared },
      Object.assign(Object.create(null), { text: '正文' }),
      JSON.parse('{"__proto__":{"text":"保留"},"constructor":"正文"}')
    ];
    for (const value of values) {
      const length = Buffer.byteLength(JSON.stringify(value), 'utf8');
      const budget = { nodes: 65_536, maxDepth: 16, bytes: length };
      expect(isPlainTransportJsonValue(value, 0, budget)).toBe(true);
      expect(budget.bytes).toBe(0);
      expect(accepts(value, length - 1)).toBe(false);
    }
  });

  it('counts mixed UTF-16 input without replacing lone surrogates or charging valid pairs twice', () => {
    let state = 0x31415926;
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
    for (let sample = 0; sample < 80; sample++) {
      const text = Array.from({ length: 96 }, () => String.fromCharCode(next() & 0xffff)).join('');
      const value = { [text]: [text, sample] };
      const length = Buffer.byteLength(JSON.stringify(value), 'utf8');
      expect(accepts(value, length)).toBe(true);
      expect(accepts(value, length - 1)).toBe(false);
    }
  });

  it('admits the existing million-character Chinese memory result including duplicated content', () => {
    const text = '记'.repeat(1_000_000);
    const value = { value: text, content: text };
    const length = Buffer.byteLength(JSON.stringify(value), 'utf8');
    expect(length).toBeGreaterThan(4 * 1024 * 1024);
    expect(accepts(value, 8 * 1024 * 1024)).toBe(true);
    expect(accepts(value, length - 1)).toBe(false);
  });

  it('rejects oversized keys and values before constructing a serialized copy', () => {
    const huge = '长'.repeat(1_000_000);
    const stringify = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
      throw new Error('serialization must not run during admission');
    });
    try {
      expect(accepts({ text: huge }, 256 * 1024)).toBe(false);
      expect(accepts({ [huge]: null }, 256 * 1024)).toBe(false);
      expect(accepts({ text: 'ordinary' }, 256 * 1024)).toBe(true);
      expect(stringify).not.toHaveBeenCalled();
    } finally {
      stringify.mockRestore();
    }
  });

  it('does not execute getters or serialization hooks while counting bytes', () => {
    const getter = vi.fn(() => 'secret');
    const toJSON = vi.fn(() => 'secret');
    expect(
      accepts(Object.defineProperty({}, 'text', { enumerable: true, get: getter }), 1024)
    ).toBe(false);
    expect(accepts({ toJSON }, 1024)).toBe(false);
    expect(getter).not.toHaveBeenCalled();
    expect(toJSON).not.toHaveBeenCalled();
  });

  it('applies admission before serialization at the physical engine settlement boundary', () => {
    const envelope = {
      kind: 'completion',
      callId: 'native-budget-check',
      ok: true,
      result: { text: '记'.repeat(1_000_000) }
    };
    const stringify = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
      throw new Error('an oversized physical response must not be copied');
    });
    try {
      expect(validateTrustedSettlement(envelope).ok).toBe(false);
      expect(stringify).not.toHaveBeenCalled();
    } finally {
      stringify.mockRestore();
    }
  });
});
