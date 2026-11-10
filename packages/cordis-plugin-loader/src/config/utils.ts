import { valueMap } from '@keeco/cosmokit';

// eslint-disable-next-line no-new-func
/** Evaluate a JavaScript expression against a loader context scope. */
export const evaluate = new Function(
  'ctx',
  'expr',
  `
  with (ctx) {
    return eval(expr)
  }
`
) as (ctx: object, expr: string) => any;

/** Recursively replace YAML `!!js` expression nodes with evaluated values. */
export function interpolate(ctx: object, value: any) {
  if (isJsExpr(value)) {
    return evaluate(ctx, value.__jsExpr);
  } else if (!value || typeof value !== 'object') {
    return value;
  } else if (Array.isArray(value)) {
    return value.map((item) => interpolate(ctx, item));
  } else {
    return valueMap(value, (item) => interpolate(ctx, item));
  }
}

/** Return true when a value is a serialized loader JavaScript expression. */
const trustedExpressions = new WeakSet<object>();

/** Only the trusted YAML include parser may brand executable nodes. JSON cannot forge this identity. */
export function createJsExpr(expression: string): JsExpr {
  const node = { __jsExpr: expression };
  trustedExpressions.add(node);
  return node;
}

export function isJsExpr(value: any): value is JsExpr {
  return value !== null && typeof value === 'object' && trustedExpressions.has(value);
}

/** Serialized JavaScript expression produced by the include YAML tag. */
export interface JsExpr {
  __jsExpr: string;
}

/** Clone configuration while retaining only parser-issued expression identities. */
export function cloneLoaderConfig<T>(value: T): T {
  if (isJsExpr(value)) return createJsExpr(value.__jsExpr) as T;
  if (Array.isArray(value)) return value.map((item) => cloneLoaderConfig(item)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, cloneLoaderConfig(child)])
    ) as T;
  return value;
}
