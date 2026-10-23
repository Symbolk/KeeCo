import type { Expression, ScalarValue } from '@keeco/contracts/graph-definition';
import {
  GraphEvaluationBudget,
  GraphEvaluationError,
  chargeGraphValue,
  compareGraphNumbers,
  graphNull,
  graphNumber,
  graphObject,
  graphValuesEqual,
  type GraphValue
} from './value.js';

export interface GraphExpressionScope {
  /** Only outputs from this execution/path admitted by the plan's data dependencies. */
  readonly outputs: ReadonlyMap<string, GraphValue>;
  readonly locals?: ReadonlyMap<string, GraphValue>;
}
const unresolved = (): never => {
  throw new GraphEvaluationError(
    'graph_value_unresolved',
    'graph reference or operand does not satisfy its contract'
  );
};
const invalid = (): never => {
  throw new GraphEvaluationError('graph_expression_invalid', 'invalid graph expression');
};

export function graphScalar(value: ScalarValue): GraphValue {
  switch (value.kind) {
    case 'null':
      return graphNull();
    case 'boolean':
      return { kind: 'boolean', value: value.boolean ?? false };
    case 'string':
      return { kind: 'string', value: value.string ?? '' };
    case 'integer': {
      const number = value.integer ?? 0;
      if (!Number.isSafeInteger(number)) return invalid();
      return graphNumber(String(number));
    }
    case 'number':
      return graphNumber(value.number);
    default:
      return invalid();
  }
}

function select(
  source: GraphValue,
  path: readonly string[],
  budget: GraphEvaluationBudget
): GraphValue {
  let value = source;
  for (const part of path) {
    budget.visit(0);
    if (value.kind !== 'object') return unresolved();
    value = Object.hasOwn(value.fields, part) ? value.fields[part]! : graphNull();
  }
  return value;
}

function reference(
  text: string,
  scope: GraphExpressionScope,
  budget: GraphEvaluationBudget
): GraphValue {
  const [root, ...path] = text.trim().split('.');
  if (!root || path.some((part) => !part)) return invalid();
  if (scope.locals?.has(root)) {
    const local = scope.locals.get(root)!;
    chargeGraphValue(local, budget);
    return select(local, path, budget);
  }
  const [port, ...properties] = path;
  if (!port) return invalid();
  const node = scope.outputs.get(root);
  if (node) chargeGraphValue(node, budget);
  if (!node || node.kind !== 'object' || !Object.hasOwn(node.fields, port)) return unresolved();
  return select(node.fields[port]!, properties, budget);
}

function boolean(value: GraphValue): boolean {
  if (value.kind !== 'boolean') return unresolved();
  return value.value;
}

function ordered(left: GraphValue, right: GraphValue): number {
  if (left.kind === 'number' && right.kind === 'number')
    return compareGraphNumbers(left.value, right.value);
  if (left.kind !== 'string' || right.kind !== 'string') return unresolved();
  // Unicode scalar ordering agrees with UTF-8, unlike JS UTF-16 ordering for
  // astral text. Compared scalar-by-scalar (a lone surrogate reads as U+FFFD,
  // the byte encoding's replacement) — the same order a UTF-8 byte compare
  // yields, without a Node Buffer.
  let i = 0;
  let j = 0;
  while (i < left.value.length && j < right.value.length) {
    const a = scalarAt(left.value, i);
    const b = scalarAt(right.value, j);
    if (a !== b) return a < b ? -1 : 1;
    i += a > 0xffff ? 2 : 1;
    j += b > 0xffff ? 2 : 1;
  }
  if (i < left.value.length) return 1;
  if (j < right.value.length) return -1;
  return 0;
}

function scalarAt(text: string, index: number): number {
  const code = text.codePointAt(index) ?? 0xfffd;
  return code >= 0xd800 && code <= 0xdfff ? 0xfffd : code;
}

/** ASTs come from the closed authoring parser/compiler; no source-code evaluation. */
export function evaluateGraphExpression(
  expression: Expression,
  scope: GraphExpressionScope,
  budget = new GraphEvaluationBudget(),
  depth = 0
): GraphValue {
  budget.visit(depth);
  const evaluate = (child: Expression, childScope = scope) =>
    evaluateGraphExpression(child, childScope, budget, depth + 1);
  const emit = (value: GraphValue) => {
    chargeGraphValue(value, budget, depth);
    return value;
  };
  switch (expression.kind) {
    case 'literal':
      return emit(graphScalar(expression.literal.value));
    case 'ref':
      return emit(reference(expression.ref.reference, scope, budget));
    case 'object':
      return emit(
        graphObject(
          expression.object.fields.map(({ name, value }) => [name, evaluate(value)] as const)
        )
      );
    case 'array':
      return emit({ kind: 'array', items: expression.array.items.map((item) => evaluate(item)) });
    case 'select': {
      if (expression.select.path.length === 0) return invalid();
      return emit(select(evaluate(expression.select.source), expression.select.path, budget));
    }
    case 'coalesce': {
      if (expression.coalesce.values.length < 2) return invalid();
      for (const candidate of expression.coalesce.values) {
        const value = evaluate(candidate);
        if (value.kind !== 'null') return value;
      }
      return graphNull();
    }
    case 'compare': {
      const { operator } = expression.compare;
      const left = evaluate(expression.compare.left),
        right = evaluate(expression.compare.right);
      if (operator === 'eq' || operator === 'ne') {
        const equal = graphValuesEqual(left, right, budget, depth + 1);
        return emit({ kind: 'boolean', value: operator === 'eq' ? equal : !equal });
      }
      const order = ordered(left, right);
      switch (operator) {
        case 'lt':
          return emit({ kind: 'boolean', value: order < 0 });
        case 'lte':
          return emit({ kind: 'boolean', value: order <= 0 });
        case 'gt':
          return emit({ kind: 'boolean', value: order > 0 });
        case 'gte':
          return emit({ kind: 'boolean', value: order >= 0 });
        default:
          return invalid();
      }
    }
    case 'boolean': {
      const { operator, operands } = expression.boolean;
      if (operator === 'not') {
        if (operands.length !== 1) return invalid();
        return emit({ kind: 'boolean', value: !boolean(evaluate(operands[0]!)) });
      }
      if (operands.length < 2 || (operator !== 'and' && operator !== 'or')) return invalid();
      for (const operand of operands) {
        const value = boolean(evaluate(operand));
        if ((operator === 'and' && !value) || (operator === 'or' && value))
          return emit({ kind: 'boolean', value });
      }
      return emit({ kind: 'boolean', value: operator === 'and' });
    }
    case 'map': {
      const { itemName, value } = expression.map;
      if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(itemName) || itemName === 'index') return invalid();
      const source = evaluate(expression.map.source);
      if (source.kind !== 'array') return unresolved();
      const items = source.items.map((item, index) => {
        const locals = new Map(scope.locals);
        locals.set(itemName, item);
        locals.set('index', graphNumber(String(index)));
        return evaluate(value, { ...scope, locals });
      });
      return emit({ kind: 'array', items });
    }
    default:
      return invalid();
  }
}

export function evaluateGraphPredicate(
  expression: Expression,
  scope: GraphExpressionScope,
  budget = new GraphEvaluationBudget()
): boolean {
  return boolean(evaluateGraphExpression(expression, scope, budget));
}
