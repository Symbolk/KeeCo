import type { DriverPendingTool } from './driver.js';

/**
 * Keys the runtime owns on a tool call's input. Model-emitted arguments may
 * never set them: toolCallId/round carry receipt-correlation metadata and
 * rawArguments/admission carry runtime-preserved payloads — all of which must
 * stay trusted. An argument object containing any of them is refused outright
 * instead of being merged (or silently overwriting the trusted value).
 */
export const RESERVED_TOOL_INPUT_KEYS = [
  'toolCallId',
  'name',
  'round',
  'rawArguments',
  'admission',
  // Dispatch-time trusted metadata (E01): constructed by the service from the
  // claimed attempt after claimDispatch, overlaid onto every command, and
  // excluded from user arguments here so a model-emitted payload can never
  // forge a principal or binding digest.
  'invocation',
  'graphRequest'
] as const;

export interface ToolAdmissionError {
  code: 'invalid_tool_arguments' | 'reserved_tool_argument';
  message: string;
}

export interface PreparedToolInput {
  /** Ledger input for the tool call: trusted metadata plus, when valid, the user arguments. */
  input: Record<string, unknown>;
  /** Set when the model-emitted payload could not be admitted; dispatch refuses the call. */
  admission?: ToolAdmissionError;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Turns a model-emitted tool call into the persistent call input: trusted
 * correlation metadata first, the verbatim argument payload under
 * rawArguments (recoverable for replay and debugging, R06), and — only when
 * the payload parses to an object free of reserved keys — its parsed
 * properties for the executor. Invalid payloads become a recorded admission
 * error; they are never silently replaced with `{}`.
 */
export function prepareToolInput(tool: DriverPendingTool, round: number): PreparedToolInput {
  const input: Record<string, unknown> = {
    toolCallId: tool.toolCallId,
    name: tool.name,
    round,
    rawArguments: tool.arguments
  };
  let parsed: unknown;
  const refused = (error: ToolAdmissionError): PreparedToolInput => ({
    // The marker rides inside the persisted input so dispatch — the
    // enforcement point — sees it and refuses the call without executing.
    input: { ...input, admission: error },
    admission: error
  });
  try {
    parsed = JSON.parse(tool.arguments);
  } catch {
    return refused({
      code: 'invalid_tool_arguments',
      message: 'Tool arguments are not valid JSON'
    });
  }
  if (!isPlainObject(parsed)) {
    return refused({
      code: 'invalid_tool_arguments',
      message: 'Tool arguments must be a JSON object'
    });
  }
  const reserved = RESERVED_TOOL_INPUT_KEYS.filter((key) => key in parsed);
  if (reserved.length > 0) {
    return refused({
      code: 'reserved_tool_argument',
      message: `Tool arguments may not set reserved key(s): ${reserved.join(', ')}`
    });
  }
  return { input: { ...input, ...parsed } };
}

/**
 * The user-controlled portion of a tool call input: everything except the
 * runtime-owned reserved keys. Exact for calls written by the current code
 * (reserved keys are refused at creation); legacy rows still yield their
 * honest subset.
 */
export function toolUserArguments(input: Record<string, unknown>): Record<string, unknown> {
  const reserved = new Set<string>(RESERVED_TOOL_INPUT_KEYS);
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (reserved.has(key)) continue;
    args[key] = value;
  }
  return args;
}

function jsonTypeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesJsonType(value: unknown, expected: string): boolean {
  switch (expected) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return isPlainObject(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    default:
      // Unknown type keyword: nothing this validator enforces.
      return true;
  }
}

/**
 * Minimal JSON-Schema subset validation for capability inputs: top-level
 * `required` keys, per-property `type`, and top-level
 * `additionalProperties: false`. Unknown keywords are ignored — a capability
 * declares the constraints dispatch enforces, nothing more. Returns null when
 * the arguments satisfy every declared constraint, or a public, field-scoped
 * message when they do not.
 */
export function validateToolArguments(
  schema: Record<string, unknown>,
  args: Record<string, unknown>
): string | null {
  const required = schema['required'];
  if (Array.isArray(required)) {
    for (const key of required) {
      if (typeof key === 'string' && !(key in args)) return `arguments.${key} is required`;
    }
  }
  const properties = schema['properties'];
  if (!isPlainObject(properties)) return null;
  if (schema['additionalProperties'] === false) {
    for (const key of Object.keys(args)) {
      if (!(key in properties)) return `arguments.${key} is not an allowed property`;
    }
  }
  for (const [key, constraint] of Object.entries(properties)) {
    if (!(key in args) || !isPlainObject(constraint)) continue;
    const expected = constraint['type'];
    if (typeof expected !== 'string') continue;
    if (!matchesJsonType(args[key], expected)) {
      return `arguments.${key} must be ${expected} (got ${jsonTypeOf(args[key])})`;
    }
  }
  return null;
}
