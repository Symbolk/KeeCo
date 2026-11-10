export type KeyValueSource = 'literal' | 'systemService' | 'managedProjection';

export interface KeyValueEntry {
  name: string;
  source: KeyValueSource;
  /** Only meaningful when source === 'literal'. */
  value?: string;
  /** Required when source !== 'literal'; forbidden when source === 'literal'. */
  binding?: string;
}

export interface KeyValueParseIssue {
  line: number;
  text: string;
  message: string;
}

export interface KeyValueParseResult {
  entries: KeyValueEntry[];
  issues: KeyValueParseIssue[];
}

/** Backend-aligned environment name pattern (`agentLifecycle/schema.ts`). */
const NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const NAME_RULE_MESSAGE = '名称仅允许大写字母、数字和下划线，且必须以字母或下划线开头';

/** Returns a Chinese validation message when `name` is non-empty and invalid. */
export function validateKeyValueName(name: string): string | undefined {
  if (!name || NAME_PATTERN.test(name)) {
    return undefined;
  }
  return NAME_RULE_MESSAGE;
}

const EMPTY_NAME_MESSAGE = '名称为空';

/**
 * Entry-mode name validation: empty names are errors here.
 * Keeps {@link validateKeyValueName} empty-tolerant for the text parser.
 */
export function validateKeyValueEntryName(name: string): string | undefined {
  if (!name) {
    return EMPTY_NAME_MESSAGE;
  }
  return validateKeyValueName(name);
}
const BINDING_PREFIXES: ReadonlyArray<{
  prefix: string;
  source: Exclude<KeyValueSource, 'literal'>;
}> = [
  { prefix: '@systemService:', source: 'systemService' },
  { prefix: '@managedProjection:', source: 'managedProjection' }
];

function stripMatchingQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function splitNameValue(raw: string): { name: string; value: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let body = trimmed;
  if (/^export\s+/i.test(body)) {
    body = body.replace(/^export\s+/i, '').trim();
  }

  const eqIndex = body.indexOf('=');
  if (eqIndex >= 0) {
    return {
      name: body.slice(0, eqIndex).trim(),
      value: stripMatchingQuotes(body.slice(eqIndex + 1).trim())
    };
  }

  const colonIndex = body.indexOf(':');
  if (colonIndex >= 0) {
    return {
      name: body.slice(0, colonIndex).trim(),
      value: stripMatchingQuotes(body.slice(colonIndex + 1).trim())
    };
  }

  return null;
}

function decodeValue(rawValue: string): Pick<KeyValueEntry, 'source' | 'value' | 'binding'> {
  for (const { prefix, source } of BINDING_PREFIXES) {
    if (rawValue.startsWith(prefix)) {
      return { source, binding: rawValue.slice(prefix.length) };
    }
  }

  // Leading `\` escapes a following `@` or `\` so literals round-trip.
  if (rawValue.startsWith('\\')) {
    return { source: 'literal', value: rawValue.slice(1) };
  }

  return { source: 'literal', value: rawValue };
}

function encodeValue(entry: KeyValueEntry): string {
  if (entry.source !== 'literal') {
    const prefix = entry.source === 'systemService' ? '@systemService:' : '@managedProjection:';
    return `${prefix}${entry.binding ?? ''}`;
  }

  const value = entry.value ?? '';
  // Escape a leading `@` (binding ambiguity) or `\` (escape marker itself).
  if (value.startsWith('@') || value.startsWith('\\')) {
    return `\\${value}`;
  }
  return value;
}

/**
 * Parse `.env` / `.properties`-style text into typed entries.
 * Returns every issue found (does not stop at the first) plus successfully parsed entries.
 */
export function parseKeyValueText(text: string): KeyValueParseResult {
  const entries: KeyValueEntry[] = [];
  const issues: KeyValueParseIssue[] = [];
  const seen = new Map<string, number>();
  const lines = text.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const original = lines[index] ?? '';
    const trimmed = original.trim();

    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      continue;
    }

    const split = splitNameValue(original);
    if (!split) {
      issues.push({
        line: lineNumber,
        text: original,
        message: '缺少名称与值的分隔符（= 或 :）'
      });
      continue;
    }

    if (!split.name) {
      issues.push({
        line: lineNumber,
        text: original,
        message: EMPTY_NAME_MESSAGE
      });
      continue;
    }

    if (!NAME_PATTERN.test(split.name)) {
      issues.push({
        line: lineNumber,
        text: original,
        message: NAME_RULE_MESSAGE
      });
      // Keep the entry so consumers can show partial success / inline fixes.
      const decoded = decodeValue(split.value);
      entries.push({ name: split.name, ...decoded });
      seen.set(split.name, lineNumber);
      continue;
    }

    const previousLine = seen.get(split.name);
    if (previousLine !== undefined) {
      issues.push({
        line: lineNumber,
        text: original,
        message: `重复的名称：${split.name}`
      });
      continue;
    }

    const decoded = decodeValue(split.value);
    entries.push({ name: split.name, ...decoded });
    seen.set(split.name, lineNumber);
  }

  return { entries, issues };
}

/** Serialize entries to `KEY=VALUE` lines that round-trip through {@link parseKeyValueText}. */
export function serializeKeyValueEntries(entries: KeyValueEntry[]): string {
  return entries.map((entry) => `${entry.name}=${encodeValue(entry)}`).join('\n');
}

/**
 * Merge by name: incoming wins, current order preserved, new names appended.
 */
export function mergeKeyValueEntries(
  current: KeyValueEntry[],
  incoming: KeyValueEntry[]
): KeyValueEntry[] {
  const incomingByName = new Map(incoming.map((entry) => [entry.name, entry]));
  const used = new Set<string>();
  const merged: KeyValueEntry[] = [];

  for (const entry of current) {
    const replacement = incomingByName.get(entry.name);
    if (replacement) {
      merged.push(replacement);
      used.add(entry.name);
    } else {
      merged.push(entry);
    }
  }

  for (const entry of incoming) {
    if (!used.has(entry.name)) {
      merged.push(entry);
      used.add(entry.name);
    }
  }

  return merged;
}
