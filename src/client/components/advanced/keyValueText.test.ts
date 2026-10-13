import { describe, expect, it } from 'vitest';
import {
  mergeKeyValueEntries,
  parseKeyValueText,
  serializeKeyValueEntries,
  type KeyValueEntry
} from './keyValueText';

describe('parseKeyValueText', () => {
  it('parses literal, systemService, and managedProjection encodings', () => {
    const result = parseKeyValueText(
      ['FOO=bar', 'SVC=@systemService:model-egress', 'PROJ=@managedProjection:home'].join('\n')
    );

    expect(result.issues).toEqual([]);
    expect(result.entries).toEqual([
      { name: 'FOO', source: 'literal', value: 'bar' },
      { name: 'SVC', source: 'systemService', binding: 'model-egress' },
      { name: 'PROJ', source: 'managedProjection', binding: 'home' }
    ]);
  });

  it('splits on the first equals only so values may contain =', () => {
    const result = parseKeyValueText('URL=https://example.com?a=1&b=2');
    expect(result.issues).toEqual([]);
    expect(result.entries[0]).toEqual({
      name: 'URL',
      source: 'literal',
      value: 'https://example.com?a=1&b=2'
    });
  });

  it('preserves # inside values and skips # / ! comment lines', () => {
    const result = parseKeyValueText(
      ['# comment', '! also comment', 'HASH=a#b', 'KEEP=ok'].join('\n')
    );
    expect(result.issues).toEqual([]);
    expect(result.entries).toEqual([
      { name: 'HASH', source: 'literal', value: 'a#b' },
      { name: 'KEEP', source: 'literal', value: 'ok' }
    ]);
  });

  it('unescapes a leading backslash on literal values', () => {
    const result = parseKeyValueText(
      ['AT=\\@not-a-binding', 'ESC=\\\\@foo', 'BS=\\\\plain'].join('\n')
    );
    expect(result.issues).toEqual([]);
    expect(result.entries).toEqual([
      { name: 'AT', source: 'literal', value: '@not-a-binding' },
      { name: 'ESC', source: 'literal', value: '\\@foo' },
      { name: 'BS', source: 'literal', value: '\\plain' }
    ]);
  });

  it('strips matched surrounding quotes from values', () => {
    const result = parseKeyValueText(
      [`DOUBLE="hello world"`, `SINGLE='path=with=eq'`, `MIXED="still'quoted'"`].join('\n')
    );
    expect(result.issues).toEqual([]);
    expect(result.entries).toEqual([
      { name: 'DOUBLE', source: 'literal', value: 'hello world' },
      { name: 'SINGLE', source: 'literal', value: 'path=with=eq' },
      { name: 'MIXED', source: 'literal', value: "still'quoted'" }
    ]);
  });

  it('tolerates export prefix and colon separators', () => {
    const result = parseKeyValueText(
      ['export FOO=bar', 'BAZ: qux', 'export QUIX: value'].join('\n')
    );
    expect(result.issues).toEqual([]);
    expect(result.entries).toEqual([
      { name: 'FOO', source: 'literal', value: 'bar' },
      { name: 'BAZ', source: 'literal', value: 'qux' },
      { name: 'QUIX', source: 'literal', value: 'value' }
    ]);
  });

  it('skips blank lines and tolerates CRLF endings', () => {
    const result = parseKeyValueText('A=1\r\n\r\nB=2\r\n');
    expect(result.issues).toEqual([]);
    expect(result.entries).toEqual([
      { name: 'A', source: 'literal', value: '1' },
      { name: 'B', source: 'literal', value: '2' }
    ]);
  });

  it('reports invalid names with the allowed pattern message', () => {
    const result = parseKeyValueText('bad-name=1');
    expect(result.entries).toEqual([{ name: 'bad-name', source: 'literal', value: '1' }]);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.line).toBe(1);
    expect(result.issues[0]?.message).toContain('大写字母');
  });

  it('reports duplicate names and keeps the first entry', () => {
    const result = parseKeyValueText(['FOO=1', 'FOO=2'].join('\n'));
    expect(result.entries).toEqual([{ name: 'FOO', source: 'literal', value: '1' }]);
    expect(result.issues).toEqual([{ line: 2, text: 'FOO=2', message: '重复的名称：FOO' }]);
  });

  it('reports missing separators and empty names without dropping silently', () => {
    const result = parseKeyValueText(['nosep', '=value', '  =also'].join('\n'));
    expect(result.entries).toEqual([]);
    expect(result.issues).toHaveLength(3);
    expect(result.issues[0]?.message).toContain('分隔符');
    expect(result.issues[1]?.message).toContain('名称为空');
    expect(result.issues[2]?.message).toContain('名称为空');
  });

  it('collects every issue instead of stopping at the first', () => {
    const result = parseKeyValueText(['nosep', 'bad=1', 'FOO=1', 'FOO=2'].join('\n'));
    expect(result.issues.length).toBeGreaterThanOrEqual(3);
    expect(result.entries.map((entry) => entry.name)).toEqual(['bad', 'FOO']);
  });
});

describe('serializeKeyValueEntries', () => {
  it('round-trips every entry shape through serialize then parse', () => {
    const entries: KeyValueEntry[] = [
      { name: 'LIT', source: 'literal', value: 'plain' },
      { name: 'EQ', source: 'literal', value: 'a=b=c' },
      { name: 'HASH', source: 'literal', value: 'a#b' },
      { name: 'AT', source: 'literal', value: '@looks-like-binding' },
      { name: 'EMPTY', source: 'literal', value: '' },
      { name: 'SVC', source: 'systemService', binding: 'model-egress' },
      { name: 'PROJ', source: 'managedProjection', binding: 'config-home' }
    ];

    const text = serializeKeyValueEntries(entries);
    expect(text).toContain('AT=\\@looks-like-binding');
    expect(text).toContain('SVC=@systemService:model-egress');
    expect(text).toContain('PROJ=@managedProjection:config-home');

    const parsed = parseKeyValueText(text);
    expect(parsed.issues).toEqual([]);
    expect(parsed.entries).toEqual(entries);
  });

  it('round-trips leading @, \\@, \\\\@, and non-leading @ without escaping the latter', () => {
    const entries: KeyValueEntry[] = [
      { name: 'AT', source: 'literal', value: '@foo' },
      { name: 'ESC', source: 'literal', value: '\\@foo' },
      { name: 'DBL', source: 'literal', value: '\\\\@foo' },
      { name: 'MID', source: 'literal', value: 'foo@bar' }
    ];

    const text = serializeKeyValueEntries(entries);
    expect(text).toBe(['AT=\\@foo', 'ESC=\\\\@foo', 'DBL=\\\\\\@foo', 'MID=foo@bar'].join('\n'));

    const parsed = parseKeyValueText(text);
    expect(parsed.issues).toEqual([]);
    expect(parsed.entries).toEqual(entries);
  });
});

describe('mergeKeyValueEntries', () => {
  it('lets incoming win by name, preserves current order, and appends new names', () => {
    const current: KeyValueEntry[] = [
      { name: 'A', source: 'literal', value: '1' },
      { name: 'B', source: 'literal', value: '2' }
    ];
    const incoming: KeyValueEntry[] = [
      { name: 'B', source: 'systemService', binding: 'svc' },
      { name: 'C', source: 'literal', value: '3' }
    ];

    expect(mergeKeyValueEntries(current, incoming)).toEqual([
      { name: 'A', source: 'literal', value: '1' },
      { name: 'B', source: 'systemService', binding: 'svc' },
      { name: 'C', source: 'literal', value: '3' }
    ]);
  });
});
