import { describe, expect, it, vi } from 'vitest';
import type { Expression, ScalarValue } from '@keeco/contracts/graph-definition';
import {
  GraphEvaluationBudget,
  GraphEvaluationError,
  compareGraphNumbers,
  encodeGraphValue,
  evaluateGraphExpression,
  evaluateGraphPredicate,
  graphNumber,
  graphNumberIsInteger,
  graphValuesEqual,
  parseGraphValue,
  type GraphExpressionScope,
  type GraphValue
} from '@keeco/agent-runtime/graph';

const literal = (value: ScalarValue): Expression => ({ kind: 'literal', literal: { value } });
const ref = (reference: string): Expression => ({ kind: 'ref', ref: { reference } });
const integer = (integer: number) => literal({ kind: 'integer', integer });
const string = (string: string) => literal({ kind: 'string', string });
const boolean = (boolean: boolean) => literal({ kind: 'boolean', boolean });
const compare = (
  operator: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte',
  left: Expression,
  right: Expression
): Expression => ({ kind: 'compare', compare: { operator, left, right } });
const scope: GraphExpressionScope = {
  outputs: new Map([
    ['source', parseGraphValue('{"response":{"total":9007199254740993,"tags":["a","b"]}}')]
  ]),
  locals: new Map([['item', parseGraphValue('{"label":"outer"}')]])
};
const run = (expression: Expression) =>
  encodeGraphValue(evaluateGraphExpression(expression, scope));

describe('exact graph value codec', () => {
  it('round-trips numeric tokens across JSON and persisted state without IEEE-754 loss', () => {
    const source =
      '{"big":9007199254740993,"decimal":0.123456789012345678901,"exponent":1e400,"negative":-0}';
    const value = parseGraphValue(source);
    expect(encodeGraphValue(value)).toBe(source);
    expect(encodeGraphValue(JSON.parse(JSON.stringify(value)) as GraphValue)).toBe(source);
    expect(graphValuesEqual(value, parseGraphValue(source))).toBe(true);
    expect(graphValuesEqual(graphNumber('1.0'), graphNumber('1'))).toBe(true);
  });
  it.each([
    ['9007199254740993', '9007199254740992', 1],
    ['0.10000000000000001', '0.1', 1],
    ['-100', '-99', -1],
    ['1e1000000', '9e999999', 1],
    ['-0', '0e50', 0],
    ['100.00', '1e2', 0],
    ['-0.001', '-0.0009', -1]
  ] as const)('compares %s and %s exactly', (a, b, expected) => {
    expect(compareGraphNumbers(a, b)).toBe(expected);
    expect(compareGraphNumbers(b, a) || 0).toBe(-expected || 0);
  });
  it('recognizes integral decimals and exponents without rounding', () => {
    for (const number of ['1.0', '1e400', '0', '-0.00', '100e-2'])
      expect(graphNumberIsInteger(number)).toBe(true);
    for (const number of ['0.000000000000000001', '1e-400', '100.001'])
      expect(graphNumberIsInteger(number)).toBe(false);
  });
  it('rejects malformed numbers and JSON instead of returning partial or coerced values', () => {
    for (const number of ['NaN', 'Infinity', '1/2', '01', '.5', '1e1000001', '1'.repeat(1025)])
      expect(() => graphNumber(number)).toThrow(GraphEvaluationError);
    for (const json of ['{"x":1} {}', '[1,]', '{', 'undefined'])
      expect(() => parseGraphValue(json)).toThrow(GraphEvaluationError);
  });
  it('preserves prototype-like keys as data and never invokes getters', () => {
    const json = '{"__proto__":{"polluted":true},"constructor":"value","toString":"data"}';
    expect(encodeGraphValue(parseGraphValue(json))).toBe(json);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    const getter = vi.fn(() => 'string');
    const hostile = Object.defineProperty({}, 'kind', { get: getter }) as GraphValue;
    expect(() => encodeGraphValue(hostile)).toThrow(GraphEvaluationError);
    expect(() =>
      evaluateGraphExpression(ref('x'), { outputs: new Map(), locals: new Map([['x', hostile]]) })
    ).toThrow(GraphEvaluationError);
    const fields = Object.defineProperty({}, 'response', { get: getter });
    const hidden: GraphValue = { kind: 'object', fields };
    expect(() => encodeGraphValue(hidden)).toThrow(GraphEvaluationError);
    expect(() =>
      evaluateGraphExpression(ref('node.response'), { outputs: new Map([['node', hidden]]) })
    ).toThrow(GraphEvaluationError);
    expect(getter).not.toHaveBeenCalled();
  });
  it('bounds nesting, tree work and UTF-8 bytes before excessive expansion', () => {
    expect(() => parseGraphValue('['.repeat(65) + '0' + ']'.repeat(65))).toThrowError(
      expect.objectContaining({ code: 'graph_evaluation_budget' })
    );
    expect(() => parseGraphValue('"中文中文"', { maxBytes: 8 })).toThrow();
    const cyclic: { kind: 'array'; items: GraphValue[] } = { kind: 'array', items: [] };
    cyclic.items.push(cyclic);
    expect(() => encodeGraphValue(cyclic)).toThrowError(
      expect.objectContaining({ code: 'graph_evaluation_budget' })
    );
    expect(() =>
      encodeGraphValue({ kind: 'array', items: new Array<GraphValue>(1_000_000) })
    ).toThrow();
    expect(() => new GraphEvaluationBudget({ maxWork: 1_000_000 })).toThrow();
    const escaped = JSON.stringify('escaped " [ ] { }');
    expect(encodeGraphValue(parseGraphValue(escaped))).toBe(escaped);
  });
});

describe('closed graph expression language', () => {
  it('evaluates literal, ref, object, array, select and coalesce without losing values', () => {
    expect(run(literal({ kind: 'boolean' }))).toBe('false');
    expect(run(literal({ kind: 'integer' }))).toBe('0');
    expect(run(literal({ kind: 'string' }))).toBe('""');
    expect(run(ref('source.response.total'))).toBe('9007199254740993');
    expect(
      run({
        kind: 'object',
        object: {
          fields: [
            { name: 'label', value: ref('item.label') },
            { name: 'array', value: { kind: 'array', array: { items: [integer(1), integer(2)] } } }
          ]
        }
      })
    ).toBe('{"array":[1,2],"label":"outer"}');
    expect(
      run({ kind: 'select', select: { source: ref('source.response'), path: ['total'] } })
    ).toBe('9007199254740993');
    expect(
      run({
        kind: 'coalesce',
        coalesce: { values: [ref('source.response.optional'), string('fallback')] }
      })
    ).toBe('"fallback"');
    for (const value of [boolean(false), integer(0), string('')])
      expect(run({ kind: 'coalesce', coalesce: { values: [value, ref('missing.port')] } })).toBe(
        run(value)
      );
  });
  it('distinguishes missing ports/nodes and invalid property traversal from optional properties', () => {
    for (const reference of [
      'missing.out',
      'source.missing',
      'source.response.total.foo',
      'source.response.optional.foo'
    ])
      expect(() => run(ref(reference))).toThrowError(
        expect.objectContaining({ code: 'graph_value_unresolved' })
      );
    expect(run(ref('source.response.optional'))).toBe('null');
    expect(run(ref('source.response.constructor'))).toBe('null');
    expect(() =>
      run({
        kind: 'coalesce',
        coalesce: { values: [ref('source.missing'), string('unsafe fallback')] }
      })
    ).toThrow();
  });
  it('compares all operators, ordered arrays, object sets, types and Unicode deterministically', () => {
    for (const [operator, expected] of [
      ['eq', false],
      ['ne', true],
      ['lt', true],
      ['lte', true],
      ['gt', false],
      ['gte', false]
    ] as const)
      expect(run(compare(operator, integer(1), integer(2)))).toBe(String(expected));
    expect(run(compare('eq', integer(42), literal({ kind: 'number', number: '42' })))).toBe('true');
    expect(run(compare('eq', string('42'), integer(42)))).toBe('false');
    expect(run(compare('gt', string('\u{10000}'), string('\uffff')))).toBe('true');
    expect(
      graphValuesEqual(
        parseGraphValue('{"b":[1,2],"a":true}'),
        parseGraphValue('{"a":true,"b":[1.0,2]}')
      )
    ).toBe(true);
    expect(graphValuesEqual(parseGraphValue('[1,2]'), parseGraphValue('[2,1]'))).toBe(false);
    expect(() => run(compare('lt', boolean(false), boolean(true)))).toThrow();
    expect(() => run(compare('lt', integer(1), string('2')))).toThrow();
  });
  it('short-circuits typed boolean expressions and rejects truthiness', () => {
    expect(
      run({
        kind: 'boolean',
        boolean: { operator: 'and', operands: [boolean(false), ref('missing.out')] }
      })
    ).toBe('false');
    expect(
      run({
        kind: 'boolean',
        boolean: { operator: 'or', operands: [boolean(true), ref('missing.out')] }
      })
    ).toBe('true');
    expect(run({ kind: 'boolean', boolean: { operator: 'not', operands: [boolean(false)] } })).toBe(
      'true'
    );
    for (const value of [string('true'), integer(1), literal({ kind: 'null' })])
      expect(() => evaluateGraphPredicate(value, scope)).toThrow();
  });
  it('isolates nested map locals, shadows correctly and restores the outer index', () => {
    const expression: Expression = {
      kind: 'map',
      map: {
        source: ref('source.response.tags'),
        itemName: 'item',
        value: {
          kind: 'object',
          object: {
            fields: [
              { name: 'outer', value: ref('item') },
              { name: 'index', value: ref('index') },
              {
                name: 'nested',
                value: {
                  kind: 'map',
                  map: {
                    source: { kind: 'array', array: { items: [integer(9)] } },
                    itemName: 'item',
                    value: ref('item')
                  }
                }
              }
            ]
          }
        }
      }
    };
    expect(run(expression)).toBe(
      '[{"index":0,"nested":[9],"outer":"a"},{"index":1,"nested":[9],"outer":"b"}]'
    );
    expect(run(ref('item.label'))).toBe('"outer"');
    expect(scope.locals!.has('index')).toBe(false);
    expect(() => run({ kind: 'map', map: { ...expression.map, itemName: 'index' } })).toThrow();
    expect(() =>
      run({ kind: 'map', map: { ...expression.map, source: string('not-array') } })
    ).toThrow();
  });
  it('rejects duplicate fields and charges shared budgets for nested maps and repeated references', () => {
    expect(() =>
      run({
        kind: 'object',
        object: {
          fields: [
            { name: 'same', value: integer(1) },
            { name: 'same', value: integer(2) }
          ]
        }
      })
    ).toThrow();
    const repeat: Expression = {
      kind: 'array',
      array: { items: Array.from({ length: 20 }, () => ref('source.response')) }
    };
    expect(() =>
      evaluateGraphExpression(repeat, scope, new GraphEvaluationBudget({ maxWork: 50 }))
    ).toThrowError(expect.objectContaining({ code: 'graph_evaluation_budget' }));
    const budget = new GraphEvaluationBudget({ maxWork: 5 });
    evaluateGraphExpression(integer(1), scope, budget);
    expect(() => evaluateGraphExpression(integer(2), scope, budget)).toThrow();
    let deep: Expression = integer(1);
    for (let i = 0; i < 70; i++) deep = { kind: 'array', array: { items: [deep] } };
    expect(() => run(deep)).toThrowError(
      expect.objectContaining({ code: 'graph_evaluation_budget' })
    );
  });
});
