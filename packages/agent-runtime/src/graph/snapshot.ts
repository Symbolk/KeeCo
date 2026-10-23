import { utf8ByteLength } from '@keeco/contracts/utf8';
import { GraphPlanBudget, planFail } from './plan-types.js';

/** Copy plain, bounded data without calling getters, toJSON or inherited methods. */
export function snapshotGraphData<T>(
  source: T,
  budget: GraphPlanBudget,
  maxBytes = 2 * 1024 * 1024,
  maxDepth = 64
): T {
  let bytes = 0;
  const copy = (value: unknown, depth: number): unknown => {
    budget.spend();
    if (depth > maxDepth)
      return planFail('graph_plan_budget', '/', 'data nesting exceeds the compilation limit');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      bytes += utf8ByteLength(value);
      if (bytes > maxBytes)
        return planFail('graph_plan_budget', '/', 'definition exceeds byte budget');
      return value;
    }
    if (!value || typeof value !== 'object')
      return planFail('graph_plan_structure', '/', 'definition must be plain JSON data');
    if (
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    )
      return planFail('graph_plan_structure', '/', 'definition contains a non-JSON object');
    const keys = Reflect.ownKeys(value);
    budget.spend(keys.length);
    if (Array.isArray(value)) {
      if (keys.length !== value.length + 1 || value.length > 100_000)
        return planFail('graph_plan_structure', '/', 'invalid definition array');
      return Array.from({ length: value.length }, (_, index) => {
        const property = Object.getOwnPropertyDescriptor(value, String(index));
        if (!property || !('value' in property) || !property.enumerable)
          return planFail(
            'graph_plan_structure',
            '/',
            'definition contains a sparse/accessor array'
          );
        return copy(property.value, depth + 1);
      });
    }
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      if (typeof key !== 'string')
        return planFail('graph_plan_structure', '/', 'symbol keys are not data');
      const property = Object.getOwnPropertyDescriptor(value, key)!;
      if (!('value' in property) || !property.enumerable)
        return planFail(
          'graph_plan_structure',
          '/',
          'definition contains an accessor/hidden field'
        );
      bytes += utf8ByteLength(key);
      result[key] = copy(property.value, depth + 1);
    }
    return result;
  };
  const result = copy(source, 0) as T;
  if (utf8ByteLength(stableJSON(result)) > maxBytes)
    planFail('graph_plan_budget', '/', 'definition exceeds byte budget');
  return result;
}

export function stableJSON(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(',')}]`;
  return `{${Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableJSON(item)}`)
    .join(',')}}`;
}

export function freezeGraphData<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeGraphData(child);
    Object.freeze(value);
  }
  return value;
}
