/** Mutable budget shared by one whole-envelope validation pass. */
export interface PlainJsonBudget {
  nodes: number;
  maxDepth?: number;
  /** Serialized UTF-8 budget, charged before JSON.stringify allocates a copy. */
  bytes?: number;
}

function spendBytes(budget: PlainJsonBudget, count: number): boolean {
  if (budget.bytes === undefined) return true;
  budget.bytes -= count;
  return budget.bytes >= 0;
}
function spendString(budget: PlainJsonBudget, text: string): boolean {
  if (budget.bytes === undefined) return true;
  if (!spendBytes(budget, 2)) return false;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    let bytes: number;
    if (unit === 34 || unit === 92) bytes = 2;
    else if (unit < 32) bytes = [8, 9, 10, 12, 13].includes(unit) ? 2 : 6;
    else if (unit < 128) bytes = 1;
    else if (unit < 2048) bytes = 2;
    else if (
      unit >= 0xd800 &&
      unit <= 0xdbff &&
      text.charCodeAt(index + 1) >= 0xdc00 &&
      text.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes = 4;
      index++;
    } else if (unit >= 0xd800 && unit <= 0xdfff) bytes = 6;
    else bytes = 3;
    if (!spendBytes(budget, bytes)) return false;
  }
  return true;
}

/** Canonical array index text: `'0'` or digits without a leading zero. */
const ARRAY_INDEX_PATTERN = /^(0|[1-9][0-9]*)$/u;

/**
 * Structural plain-JSON check for settlement envelopes, REALM-AGNOSTIC by
 * design: it never compares against THIS realm's `Object.prototype`, so a
 * plain object created inside the evaluated bundle's realm validates
 * normally. Rules:
 *
 * - allowed leaves: string, finite number, boolean, null;
 * - rejected: functions, bigint, symbol, `undefined`, NaN/Infinity;
 * - objects only: prototype is `null`, or ANY realm's root object prototype
 *   (recognisable without a host-realm identity comparison because its own
 *   prototype is `null`);
 * - arrays only: ANY realm's ordinary array shape — `Array.prototype` whose
 *   own prototype is that realm's `Object.prototype` (NOT `null`: an array
 *   prototype's prototype is Object.prototype in every realm). Null-proto,
 *   re-rooted or subclass-of-Array instances are refused like every other
 *   class instance;
 * - every own property is a DATA property — an accessor (getter/setter) is
 *   rejected WITHOUT being executed, and no property getter, inherited
 *   `toJSON` or array iterator runs during validation: array elements are
 *   read through their own data descriptors by canonical index, never via
 *   `for…of` or element access;
 * - bounded: depth ≤ 16, ≤
 *   4096 nodes (LEAVES CHARGED like
 *   containers, so an enormous primitive array cannot outrun the work
 *   budget), no cycles (the depth bound stops them);
 * - any reflection THROW against a hostile value (e.g. a revoked proxy)
 *   refuses validation instead of propagating.
 *
 * The engine validates each envelope with this BEFORE settling (trusted
 * side); the host re-validates with the same helper.
 */
export function isPlainTransportJsonValue(
  value: unknown,
  depth = 0,
  budget?: PlainJsonBudget
): boolean {
  const spend = budget ?? { nodes: 4096 };
  // EVERY node is charged, leaves included — see the bounds rule above.
  if (spend.nodes <= 0) return false;
  if (value === null) {
    spend.nodes -= 1;
    return spendBytes(spend, 4);
  }
  const type = typeof value;
  if (type === 'string') {
    spend.nodes -= 1;
    return spendString(spend, value as string);
  }
  if (type === 'number') {
    spend.nodes -= 1;
    return Number.isFinite(value) && spendBytes(spend, String(value).length);
  }
  if (type === 'boolean') {
    spend.nodes -= 1;
    return spendBytes(spend, value === true ? 4 : 5);
  }
  if (type !== 'object') return false; // bigint, symbol, function, undefined
  if (depth >= (spend.maxDepth ?? 16)) return false;
  spend.nodes -= 1;
  // All reflection is guarded — from the FIRST trap on: a hostile value
  // that throws under reflection (a revoked proxy throws already in
  // Array.isArray, at the ROOT just like nested) is refused, never
  // propagated as an error.
  try {
    const isarray = Array.isArray(value);
    if (Object.getOwnPropertySymbols(value).length !== 0) return false;
    const prototype = Object.getPrototypeOf(value);
    // Prototype chains JSON can stay faithful to, WITHOUT comparing to this
    // realm's intrinsics. Objects: [], [proto] or [proto, null]. Arrays:
    // [Array.prototype, Object.prototype, null] — one hop DEEPER than a
    // root object, because an array prototype's own prototype is that
    // realm's Object.prototype, not null.
    if (isarray) {
      if (prototype === null) return false; // stripped array
      const above = Object.getPrototypeOf(prototype);
      if (above === null) return false; // re-rooted array (skipped Array.prototype)
      if (Object.getPrototypeOf(above) !== null) return false; // subclass-of-Array
      // An inherited `toJSON` would execute during the size serialization:
      // refuse it by OWN descriptor (a descriptor read runs no code).
      if (Object.getOwnPropertyDescriptor(prototype, 'toJSON') !== undefined) return false;
      if (Object.getOwnPropertyDescriptor(above, 'toJSON') !== undefined) return false;
    } else {
      if (prototype !== null) {
        if (Object.getPrototypeOf(prototype) !== null) return false; // class/foreign instance
        if (Object.getOwnPropertyDescriptor(prototype, 'toJSON') !== undefined) return false;
      }
    }
    // Own-property descriptors as a MAP (NOT an iterable): reading a
    // descriptor never invokes a getter — the accessor decision below is
    // made from descriptor SHAPE, so validation executes no untrusted code.
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Object.keys(descriptors);
    if (keys.length > spend.nodes) return false; // more own props than budget remains
    if (!spendBytes(spend, 2)) return false;
    for (const key of keys) {
      const descriptor = descriptors[key];
      if (descriptor === undefined) return false;
      if (descriptor.get !== undefined || descriptor.set !== undefined) return false;
    }
    if (isarray) {
      // Dense canonical indices only, read from descriptors: sparse arrays
      // and non-index own properties are refused; no iterator protocol and
      // no element access ever runs.
      const length = descriptors['length']?.value;
      if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
        return false;
      }
      let indices = 0;
      for (const key of keys) {
        if (key === 'length') continue;
        if (!ARRAY_INDEX_PATTERN.test(key)) return false;
        indices += 1;
      }
      if (indices !== length) return false; // sparse (or length lie)
      if (!spendBytes(spend, Math.max(0, length - 1))) return false;
      for (let index = 0; index < length; index += 1) {
        const descriptor = descriptors[String(index)];
        if (descriptor === undefined) return false;
        if (!isPlainTransportJsonValue(descriptor.value, depth + 1, spend)) return false;
      }
      return true;
    }
    if (!spendBytes(spend, Math.max(0, keys.length - 1))) return false;
    for (const key of keys) {
      const descriptor = descriptors[key];
      if (descriptor === undefined) return false;
      if (!spendString(spend, key) || !spendBytes(spend, 1)) return false;
      if (!isPlainTransportJsonValue(descriptor.value, depth + 1, spend)) return false;
    }
    return true;
  } catch {
    return false; // hostile reflection refused, never an unhandled error
  }
}
