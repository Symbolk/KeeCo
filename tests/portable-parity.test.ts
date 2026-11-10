import { describe, expect, it } from 'vitest';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

import { sha256Hex } from '../packages/contracts/src/sha256.js';
import { jsonDomainDeepEqual, JsonDomainError } from '../packages/contracts/src/json-domain.js';
import { decodeUtf8Bytes, createUtf8StreamDecoder } from '../packages/contracts/src/utf8.js';
import { decodeBase64Text, encodeBase64Text } from '../packages/contracts/src/base64.js';

/**
 * SOURCE-PARITY CORPUS for the portable contracts (phase 5b R1B): the
 * fallback implementations are pinned byte-for-byte against the Node
 * authorities they replace — NOT by claim, by exhaustive comparison over
 * every value class these seams actually receive:
 *
 *  - `sha256Hex` vs `createHash('sha256')` on empty/ASCII/CJK/emoji/long
 *    inputs (every UTF-8 byte-length class 1..4);
 *  - `jsonDomainDeepEqual` vs `util.isDeepStrictEqual` on the SUPPORTED
 *    domain only (arrays including empty/nested/extra-key, plain objects,
 *    null, symmetric undefined, +0/-0, prototype roots, depth bounds) —
 *    values OUTSIDE the domain (Date, symbol, sparse, accessor, cycles)
 *    must THROW `JsonDomainError`, never approximate Node's answer;
 *  - `decodeUtf8Bytes` vs `Buffer.toString('utf8')` — WHATWG maximal-subpart
 *    U+FFFD replacement on truncated/invalid sequences, no BOM strip.
 */

const nodeSha256Hex = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

describe('portable sha256 parity with node:crypto', () => {
  const corpus = [
    '',
    'a',
    'keeco',
    'hello world, 密码学测试, Привет,こんにちは, 안녕하세요',
    'emoji 👍🇨🇳👨‍👩‍👧‍👦 mixed with ascii',
    'nul-in-string\u0000-and-controls\t\n\r',
    'x'.repeat(100_000),
    JSON.stringify({ sorted: [1, 2, 3], nested: { deep: { deeper: true } } })
  ];

  it('is byte-identical across every UTF-8 length class', () => {
    for (const text of corpus) {
      expect(sha256Hex(text)).toBe(nodeSha256Hex(text));
    }
  });

  it('produces the published digests (self-check of the corpus itself)', () => {
    // Known vector: SHA-256 of the empty string.
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('jsonDomainDeepEqual parity with util.isDeepStrictEqual (supported domain)', () => {
  /** Every pair of IN-DOMAIN values with Node's expected verdict. */
  const equalPairs: unknown[][] = [
    [null, null],
    [true, true],
    [false, false],
    ['', ''],
    ['keeco', 'keeco'],
    [0, 0],
    [-0, -0],
    [42.5, 42.5],
    [undefined, undefined],
    [[], []],
    [
      [1, 2, 3],
      [1, 2, 3]
    ],
    [
      [1, [2, [3, [4, []]]]],
      [1, [2, [3, [4, []]]]]
    ], // nested arrays
    [[null], [null]],
    [[undefined], [undefined]],
    [{}, {}],
    [
      { a: 1, b: null },
      { b: null, a: 1 }
    ], // key order does not matter
    [{ a: { b: { c: [1, { d: null }] } } }, { a: { b: { c: [1, { d: null }] } } }],
    [{ u: undefined }, { u: undefined }], // optional-field case these seams produce
    [Object.create(null), Object.create(null)], // same prototype root
    [{ 引: '用' }, { 引: '用' }]
  ];
  const unequalPairs: unknown[][] = [
    [null, {}], // null never matches an object (the R1 crash case)
    [{}, null],
    [null, []],
    [[], null],
    [true, false],
    ['1', 1],
    [0, -0], // SameValue: +0 does NOT equal -0
    [0, undefined],
    [undefined, null],
    [[], [0]],
    [[0], []],
    [
      [1, 2, 3],
      [1, 2, 4]
    ],
    [
      [1, 2],
      [2, 1]
    ],
    [
      [1, [2]],
      [1, [3]]
    ],
    [{ a: 1 }, { a: 2 }],
    [{ a: 1 }, { b: 1 }],
    [{ a: 1 }, { a: 1, b: 2 }],
    [{}, Object.create(null)], // different prototype roots
    [Object.create(null), {}],
    [{ u: undefined }, {}], // an explicitly-undefined key is a real difference
    [{ a: undefined }, { b: undefined }]
  ];

  it('agrees with Node on every equal pair', () => {
    for (const [left, right] of equalPairs) {
      expect(isDeepStrictEqual(left, right)).toBe(true);
      expect(jsonDomainDeepEqual(left, right)).toBe(true);
    }
  });

  it('agrees with Node on every unequal pair', () => {
    for (const [left, right] of unequalPairs) {
      expect(isDeepStrictEqual(left, right)).toBe(false);
      expect(jsonDomainDeepEqual(left, right)).toBe(false);
    }
  });

  it('compares arrays with extra enumerable non-index keys by value (Node parity)', () => {
    const attach = (array: unknown[], key: string, value: unknown): void => {
      Object.defineProperty(array, key, {
        enumerable: true,
        configurable: true,
        writable: true,
        value
      });
    };
    const withExtra: unknown[] = [1, 2];
    attach(withExtra, 'tag', 'x');
    const sameExtra: unknown[] = [1, 2];
    attach(sameExtra, 'tag', 'x');
    const otherValue: unknown[] = [1, 2];
    attach(otherValue, 'tag', 'y');
    const noExtra: unknown[] = [1, 2];
    expect(isDeepStrictEqual(withExtra, sameExtra)).toBe(true);
    expect(jsonDomainDeepEqual(withExtra, sameExtra)).toBe(true);
    expect(isDeepStrictEqual(withExtra, otherValue)).toBe(false);
    expect(jsonDomainDeepEqual(withExtra, otherValue)).toBe(false);
    expect(isDeepStrictEqual(withExtra, noExtra)).toBe(false);
    expect(jsonDomainDeepEqual(withExtra, noExtra)).toBe(false);

    // "4294967295" (2³²−1) is NOT a canonical array index — it is a non-index
    // ATTACHMENT (it would round into the `length` slot), so Node compares it
    // by value; a digits-only regex that treats it as an element would skip
    // it and silently equate different values.
    const edgeA: unknown[] = [1, 2];
    attach(edgeA, '4294967295', 'edge');
    const edgeB: unknown[] = [1, 2];
    attach(edgeB, '4294967295', 'edge');
    const edgeC: unknown[] = [1, 2];
    attach(edgeC, '4294967295', 'different');
    expect(isDeepStrictEqual(edgeA, edgeB)).toBe(true);
    expect(jsonDomainDeepEqual(edgeA, edgeB)).toBe(true);
    expect(isDeepStrictEqual(edgeA, edgeC)).toBe(false);
    expect(jsonDomainDeepEqual(edgeA, edgeC)).toBe(false);

    // An index-SHAPED key is a REAL element slot, never an attachment:
    // Object.defineProperty(array, "9", …) GROWS length to 10 and leaves
    // holes 2..8 — a canonical index key cannot exist outside `length`.
    // The result is a SPARSE array, which is explicitly OUT of domain: the
    // portable comparator throws typed on BOTH comparisons, while Node's
    // own comparator still answers the pairs (its verdicts pinned here).
    const farA: unknown[] = [1, 2];
    attach(farA, '9', 'far');
    const farB: unknown[] = [1, 2];
    attach(farB, '9', 'far');
    const farC: unknown[] = [1, 2];
    attach(farC, '9', 'changed');
    expect(farA.length).toBe(10);
    expect(farB.length).toBe(10);
    expect(farC.length).toBe(10);
    expect(isDeepStrictEqual(farA, farB)).toBe(true);
    expect(isDeepStrictEqual(farA, farC)).toBe(false);
    expect(() => jsonDomainDeepEqual(farA, farB)).toThrow(JsonDomainError);
    expect(() => jsonDomainDeepEqual(farA, farC)).toThrow(JsonDomainError);
  });

  it('supports nesting up to the depth bound and refuses beyond it', () => {
    const nest = (depth: number): unknown => {
      let value: unknown = { leaf: true };
      for (let index = 0; index < depth; index += 1) value = { child: value };
      return value;
    };
    // Inside the bound: equals Node.
    const shallow = nest(60);
    expect(jsonDomainDeepEqual(shallow, nest(60))).toBe(true);
    expect(isDeepStrictEqual(shallow, nest(60))).toBe(true);
    // Beyond the bound: a TYPED domain error, never a hang or a stack overflow.
    expect(() => jsonDomainDeepEqual(nest(70), nest(70))).toThrow(JsonDomainError);
  });

  it('refuses cycles typed instead of hanging', () => {
    const cyclic: Record<string, unknown> = { name: 'cycle' };
    cyclic['self'] = cyclic;
    expect(() => jsonDomainDeepEqual(cyclic, { name: 'cycle' })).toThrow(JsonDomainError);
    expect(() => jsonDomainDeepEqual(cyclic, cyclic)).toThrow(JsonDomainError);
  });

  it('refuses everything outside the JSON domain typed (never approximates)', () => {
    const outOfDomain: unknown[] = [
      new Date('2026-01-01T00:00:00Z'),
      NaN,
      Infinity,
      -Infinity,
      10n,
      Symbol('sym'),
      () => undefined,
      new Map([[1, 2]]),
      new Set([1]),
      new Uint8Array([1, 2]),
      new ArrayBuffer(2),
      new (class Instance {
        value = 1;
      })()
    ];
    for (const value of outOfDomain) {
      expect(() => jsonDomainDeepEqual(value, value)).toThrow(JsonDomainError);
    }
    // Sparse arrays and accessor/symbol-keyed properties.
    const sparse: unknown[] = [1];
    delete sparse[0];
    expect(() => jsonDomainDeepEqual(sparse, sparse)).toThrow(JsonDomainError);
    const withGetter: Record<string, unknown> = {};
    Object.defineProperty(withGetter, 'a', { enumerable: true, get: () => 1 });
    expect(() => jsonDomainDeepEqual(withGetter, { a: 1 })).toThrow(JsonDomainError);
    const nonEnumerable: Record<string, unknown> = {};
    Object.defineProperty(nonEnumerable, 'a', { enumerable: false, value: 1 });
    expect(() => jsonDomainDeepEqual(nonEnumerable, {})).toThrow(JsonDomainError);
    const symbolKeyed: Record<string, unknown> = {};
    Object.defineProperty(symbolKeyed, 's', { enumerable: true, value: 1 });
    (symbolKeyed as Record<symbol, unknown>)[Symbol('k')] = 2;
    expect(() => jsonDomainDeepEqual(symbolKeyed, { s: 1 })).toThrow(JsonDomainError);
    // A class instance is a non-plain prototype.
    expect(() => jsonDomainDeepEqual(new Date(), {})).toThrow(JsonDomainError);
  });
});

describe('decodeUtf8Bytes parity with Buffer.toString("utf8")', () => {
  /** Byte arrays (hex) covering valid and INVALID UTF-8, with expectations
   * taken from Node's own decoder at test time — WHATWG maximal-subpart
   * U+FFFD replacement, no BOM strip. */
  const corpus: { label: string; bytes: number[] }[] = [
    { label: 'empty', bytes: [] },
    { label: 'ascii', bytes: [...Buffer.from('hello world')] },
    { label: '2-byte valid (é)', bytes: [0xc3, 0xa9] },
    { label: '3-byte valid (密)', bytes: [0xe5, 0xaf, 0x86] },
    { label: '4-byte valid (😀)', bytes: [0xf0, 0x9f, 0x98, 0x80] },
    { label: 'BOM preserved (not stripped)', bytes: [0xef, 0xbb, 0xbf, 0x61] },
    { label: 'U+FFFD itself', bytes: [0xef, 0xbf, 0xbd] },
    { label: 'truncated 2-byte', bytes: [0xc3] },
    { label: 'truncated 3-byte (1 of 3)', bytes: [0xe5] },
    { label: 'truncated 3-byte (2 of 3)', bytes: [0xe5, 0xaf] },
    { label: 'truncated 4-byte (1..3 of 4)', bytes: [0xf0, 0x9f] },
    { label: 'truncated 4-byte (3 of 4)', bytes: [0xf0, 0x9f, 0x98] },
    { label: 'invalid continuation alone', bytes: [0x80] },
    { label: 'maximal subpart: C3 followed by new sequence', bytes: [0xc3, 0x41] },
    { label: 'maximal subpart: E5 AF then ascii', bytes: [0xe5, 0xaf, 0x41] },
    { label: 'overlong encoding C0 80', bytes: [0xc0, 0x80] },
    { label: 'surrogate half encoded (ED A0 80)', bytes: [0xed, 0xa0, 0x80] },
    { label: 'F5 out of range', bytes: [0xf5, 0x80, 0x80, 0x80] },
    { label: 'mixed valid and invalid', bytes: [0x61, 0xe5, 0xaf, 0x86, 0xff, 0x62] },
    {
      label: 'long mixed CJK+emoji text',
      bytes: [...Buffer.from('混合文本 😀 密码学 🚀 truncated-end →')]
    }
  ];

  it('is identical to Node on every corpus entry', () => {
    for (const entry of corpus) {
      const bytes = Uint8Array.from(entry.bytes);
      const expected = Buffer.from(bytes).toString('utf8');
      const actual = decodeUtf8Bytes(bytes);
      // Compare by code point: the corpus deliberately contains U+FFFD and
      // lone-surrogate-shaped expectations.
      expect([...actual]).toEqual([...expected]);
    }
  });

  it('round-trips every valid string exactly', () => {
    const texts = [
      '',
      'ascii only',
      '中文和英文 mixed content',
      'emoji family 👨‍👩‍👧‍👦 and ZWJ sequences',
      'controls \u0000\u0001 and \u007f'
    ];
    for (const text of texts) {
      const encoded = Buffer.from(text, 'utf8');
      expect(decodeUtf8Bytes(Uint8Array.from(encoded))).toBe(text);
    }
  });
});

describe('decodeBase64Text parity with Buffer.from(text, "base64")', () => {
  /**
   * Node's base64 decoder is LENIENT in exactly three ways this codec must
   * reproduce (it replaced `Buffer.from(text, 'base64')` in the provider
   * adapters): both alphabets are accepted interchangeably (including MIXED),
   * characters outside the alphabet are skipped, and the FIRST `=` ends the
   * input — Node never resumes after padding.
   */
  const corpus = [
    '',
    'Zg==',
    'Zg==AAAA', // padding terminates: only 'f', never the trailing zero bytes
    'Zg=A', // padding terminates even mid-group
    'Zm9vYmFy',
    'Zm9vYmFy==',
    '-_8=', // URL-safe alphabet: fb ff
    '+/8=',
    '_-_-',
    'a-b_cd+/ef==', // mixed standard and URL-safe in one input
    '  Zm9v\n YmFy  ', // whitespace skipped
    'Zm9v!!YmFy??', // junk skipped
    'Zg',
    'Zm8',
    'Zm9v',
    'AAAA',
    'QUJDREVGR0g=',
    'TWFuIGlzIGRpc3Rpbmd1aXNoZWQsIG5vdCBvbmx5IGJ5IGhpcyByZWFzb24sIGJ1dCBieSB0aGlzLg==',
    'x'.repeat(3000), // long junk-free single run
    `${Buffer.from('密码学测试 with emoji 🚀').toString('base64')}====ignored-tail`
  ];

  it('is byte-identical to Node on every corpus entry', () => {
    for (const text of corpus) {
      expect([...decodeBase64Text(text)]).toEqual([...Buffer.from(Buffer.from(text, 'base64'))]);
    }
  });

  it('round-trips its own canonical encoding', () => {
    // Deterministic payload across every residue class mod 3.
    const payload = Uint8Array.from({ length: 257 }, (_, index) => (index * 31) & 0xff);
    expect([...decodeBase64Text(encodeBase64Text(payload))]).toEqual([...payload]);
  });
});

describe('createUtf8StreamDecoder parity with WHATWG TextDecoder streaming', () => {
  /** Valid and malformed byte strings, each split at EVERY cut point. */
  const streams: { label: string; bytes: number[]; fatalThrows: boolean }[] = [
    { label: 'ascii', bytes: [...Buffer.from('stream me')], fatalThrows: false },
    { label: 'CJK+emoji', bytes: [...Buffer.from('流式文本 🚀 密码')], fatalThrows: false },
    {
      label: 'BOM-prefixed',
      bytes: [0xef, 0xbb, 0xbf, ...Buffer.from('mark')],
      fatalThrows: false
    },
    { label: 'invalid 0xff', bytes: [0x61, 0xff, 0x62], fatalThrows: true },
    { label: 'truncated tail', bytes: [0xe4, 0xb8], fatalThrows: true },
    { label: 'overlong C0 80', bytes: [0xc0, 0x80], fatalThrows: true },
    { label: 'maximal subpart', bytes: [0xe5, 0xaf, 0x41], fatalThrows: true }
  ];

  const decodeWithNode = (bytes: number[], fatal: boolean, cuts: number[]): string => {
    // ignoreBOM: the shared CORE deliberately does not consume a BOM (the
    // realm TextDecoder wrapper owns that policy — pinned separately in the
    // chat suite). Node with ignoreBOM:true matches the core's no-strip rule.
    const decoder = new TextDecoder('utf-8', { fatal, ignoreBOM: true });
    let out = '';
    let start = 0;
    for (const cut of [...cuts, bytes.length]) {
      out += decoder.decode(Uint8Array.from(bytes.slice(start, cut)), { stream: true });
      start = cut;
    }
    out += decoder.decode();
    return out;
  };

  const decodeWithPort = (bytes: number[], fatal: boolean, cuts: number[]): string => {
    const decoder = createUtf8StreamDecoder({ fatal });
    let out = '';
    let start = 0;
    for (const cut of [...cuts, bytes.length]) {
      out += decoder.push(Uint8Array.from(bytes.slice(start, cut)));
      start = cut;
    }
    out += decoder.finish();
    return out;
  };

  it('matches Node in replacement mode across every split point', () => {
    for (const stream of streams) {
      for (let cut = 0; cut <= stream.bytes.length; cut += 1) {
        expect([...decodeWithPort(stream.bytes, false, [cut])]).toEqual([
          ...decodeWithNode(stream.bytes, false, [cut])
        ]);
      }
    }
  });

  it('agrees with Node fatal mode on WHICH streams throw, and on output when none does', () => {
    for (const stream of streams) {
      for (let cut = 0; cut <= stream.bytes.length; cut += 1) {
        let nodeThrew = false;
        try {
          decodeWithNode(stream.bytes, true, [cut]);
        } catch {
          nodeThrew = true;
        }
        let portThrew = false;
        try {
          decodeWithPort(stream.bytes, true, [cut]);
        } catch {
          portThrew = true;
        }
        expect(portThrew).toBe(nodeThrew);
        expect(stream.fatalThrows).toBe(nodeThrew);
        if (!nodeThrew) {
          expect([...decodeWithPort(stream.bytes, true, [cut])]).toEqual([
            ...decodeWithNode(stream.bytes, true, [cut])
          ]);
        }
      }
    }
  });

  it('never throws in replacement mode and replaces exactly like Node', () => {
    for (const stream of streams) {
      const node = decodeWithNode(stream.bytes, false, []);
      const port = decodeWithPort(stream.bytes, false, []);
      expect([...port]).toEqual([...node]);
    }
  });
});
