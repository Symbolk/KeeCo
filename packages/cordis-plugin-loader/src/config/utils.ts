import { isJsExpr } from '../config-data.js';
export { cloneLoaderConfig, createJsExpr, isJsExpr, type JsExpr } from '../config-data.js';
import { valueMap } from '@keeco/cosmokit';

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
