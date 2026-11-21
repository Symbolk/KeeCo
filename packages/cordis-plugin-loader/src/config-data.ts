import type { Dict } from '@keeco/cosmokit';
import type { Inject } from '@keeco/cordis';

/** Serialized plugin entry options stored in loader config files. */
export interface EntryOptions {
  /** Stable id inside the containing entry tree. */
  id: string;
  /** Module specifier imported by the entry tree. */
  name: string;
  /** Config passed to the plugin. */
  config?: any;
  /** Marks this entry as a nested group. */
  group?: boolean | null;
  /** Prevents this entry and descendants from running. */
  disabled?: boolean | null;
  /** Required services or service intercept config for this entry. */
  inject?: Inject | null;
  intercept?: Dict | null;
  isolate?: Dict<true | string> | null;
}

export interface ConfigEntryChange<Group = { data: EntryOptions[] }> {
  id: string;
  group: Group;
  from?: Group;
  options?: EntryOptions;
  legacy?: EntryOptions;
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
