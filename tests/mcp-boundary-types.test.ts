import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MCP_LIMITS,
  McpBoundaryError,
  canonical,
  capabilityId,
  checkedJson,
  digest,
  redact,
  scopeOf,
  type InvocationContext
} from '../packages/protocol-mcp/src/types.js';

/** Assert the typed error AND its code, not just "something threw". */
function expectBoundary(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(McpBoundaryError);
    expect((error as McpBoundaryError).code).toBe(code);
    return;
  }
  throw new Error(`expected McpBoundaryError(${code}) but nothing was thrown`);
}

describe('canonical: JSON 规范化契约', () => {
  it('按键名字典序排序，与插入顺序无关', () => {
    expect(canonical({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonical({ a: 2, b: 1 })).toBe('{"a":2,"b":1}');
  });

  it('递归规范化嵌套对象，数组保持原有次序', () => {
    expect(canonical({ z: { b: 1, a: 2 }, a: [3, { d: 4, c: 5 }] })).toBe(
      '{"a":[3,{"c":5,"d":4}],"z":{"a":2,"b":1}}'
    );
  });

  it('对字符串键与值做 JSON 转义并可无损往返', () => {
    const value = { q: 'a"b\nc', u: '中' };
    const encoded = canonical(value);
    expect(encoded).toContain('\\n');
    expect(JSON.parse(encoded)).toEqual(value);
  });

  it.each([
    ['null', null, 'null'],
    ['true', true, 'true'],
    ['false', false, 'false'],
    ['整数', 42, '42'],
    ['负小数', -1.5, '-1.5'],
    ['字符串', 'plain', '"plain"']
  ])('基础类型 %s 采用 JSON 编码', (_label, value, expected) => {
    expect(canonical(value)).toBe(expected);
  });

  it.each([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['undefined', undefined],
    ['function', () => 1],
    ['symbol', Symbol('x')],
    ['bigint', 1n],
    ['bigint 嵌套', { deep: [1n] }],
    ['对象属性 undefined', { a: undefined }],
    ['数组内 NaN', [NaN]]
  ])('非法输入 %s 统一抛 invalid_json（不泄漏原生异常）', (_label, value) => {
    expectBoundary(() => canonical(value), 'invalid_json');
  });

  it('循环引用被明确拒绝，不再递归到栈溢出', () => {
    const cyclic: Record<string, unknown> = { name: 'root' };
    cyclic.self = cyclic;
    expectBoundary(() => canonical(cyclic), 'invalid_json');

    const mutual: Record<string, unknown> = {};
    mutual.peer = { back: mutual };
    expectBoundary(() => canonical(mutual), 'invalid_json');
  });

  it('同一对象出现在兄弟位置仍合法（只拒绝祖先环）', () => {
    const shared = { a: 1 };
    expect(canonical([shared, shared])).toBe('[{"a":1},{"a":1}]');
    expect(canonical({ left: shared, right: shared })).toBe('{"left":{"a":1},"right":{"a":1}}');
  });

  it('规范化是幂等的：二次规范化结果不变', () => {
    const value = { z: [1, { b: 2, a: 3 }], a: 'x' };
    const once = canonical(value);
    expect(canonical(JSON.parse(once))).toBe(once);
  });
});

describe('digest / capabilityId: 确定性标识', () => {
  it('digest 对键顺序不敏感、对值敏感', () => {
    expect(digest({ b: 1, a: 2 })).toBe(digest({ a: 2, b: 1 }));
    expect(digest({ a: 2 })).not.toBe(digest({ a: 3 }));
  });

  it('digest 输出 64 位小写十六进制 sha256', () => {
    expect(digest({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('capabilityId 带 mcp. 前缀，且连接 ID 与工具名位置不串位', () => {
    expect(capabilityId('conn-1', 'tool-a')).toBe(`mcp.${digest(['conn-1', 'tool-a'])}`);
    expect(capabilityId('conn-1', 'tool-a')).not.toBe(capabilityId('tool-a', 'conn-1'));
    expect(capabilityId('c', 't')).not.toBe(capabilityId('ct', ''));
  });
});

describe('checkedJson: 字节与类型门禁', () => {
  it('maxBytes 恰好等于编码字节数时通过，少 1 字节即拒绝', () => {
    const value = { b: 1, a: 2 };
    const bytes = Buffer.byteLength(canonical(value));
    expect(checkedJson(value, bytes)).toEqual({ a: 2, b: 1 });
    expectBoundary(() => checkedJson(value, bytes - 1), 'size_limit');
  });

  it('按 UTF-8 字节而非字符数计数', () => {
    const value = { v: '中' };
    const bytes = Buffer.byteLength(canonical(value));
    expect(bytes).toBeGreaterThan(canonical(value).length);
    expect(checkedJson(value, bytes)).toEqual(value);
    expectBoundary(() => checkedJson(value, bytes - 1), 'size_limit');
  });

  it('返回规范化后的深拷贝，不复用传入对象引用', () => {
    const value = { a: 1 };
    const out = checkedJson(value, 100);
    expect(out).toEqual(value);
    expect(out).not.toBe(value);
    (out as { a: number }).a = 9;
    expect(value.a).toBe(1);
  });

  it('非有限数在规范化阶段即被拒绝，不静默降级为 null', () => {
    expectBoundary(() => checkedJson({ v: NaN }, 100), 'invalid_json');
  });
});

describe('redact: 凭据脱敏', () => {
  it('递归脱敏字符串、数组元素、对象值与键名', () => {
    expect(
      redact({ k: 'xTOKENx', arr: ['aTOKENb'], deep: { TOKEN: 'v', n: 1 } }, ['TOKEN'])
    ).toEqual({
      k: 'x[REDACTED]x',
      arr: ['a[REDACTED]b'],
      deep: { '[REDACTED]': 'v', n: 1 }
    });
  });

  it('多个 secret 全部生效，同一 secret 重复出现全部替换', () => {
    expect(redact({ s: 'aXbYa' }, ['a', 'Y'])).toEqual({ s: '[REDACTED]Xb[REDACTED][REDACTED]' });
  });

  it('空 secret 不误伤，非字符串 Json 原语原样保留', () => {
    expect(redact({ s: 'abc' }, [''])).toEqual({ s: 'abc' });
    expect(redact({ n: 1, b: true, z: null, arr: [1, false] }, ['x'])).toEqual({
      n: 1,
      b: true,
      z: null,
      arr: [1, false]
    });
  });

  it('不修改传入对象（返回新结构）', () => {
    const original = { k: 'xTOKENx', nested: { v: 'TOKEN' } };
    const snapshot = JSON.stringify(original);
    redact(original, ['TOKEN']);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});

describe('scopeOf / 错误类型 / 默认限额', () => {
  it('scopeOf 固定按 tenant/workspace/kind/subject 顺序返回', () => {
    const invocation = {
      principal: { tenantId: 'T', workspaceId: 'W', subjectKind: 'user', subjectId: 'S' }
    } as unknown as InvocationContext;
    expect(scopeOf(invocation)).toEqual(['T', 'W', 'user', 'S']);
  });

  it('McpBoundaryError 暴露稳定 code、name 与 message', () => {
    const error = new McpBoundaryError('size_limit');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('McpBoundaryError');
    expect(error.code).toBe('size_limit');
    expect(error.message).toBe('MCP boundary: size_limit');
  });

  it('DEFAULT_MCP_LIMITS 每一项均为正的有限数（配置漂移守卫）', () => {
    for (const [key, value] of Object.entries(DEFAULT_MCP_LIMITS)) {
      expect(Number.isFinite(value), `${key} 必须是有限数`).toBe(true);
      expect(value, `${key} 必须为正`).toBeGreaterThan(0);
    }
    expect(DEFAULT_MCP_LIMITS.maxInputRounds).toBeLessThanOrEqual(
      DEFAULT_MCP_LIMITS.maxInputRequests
    );
  });
});
