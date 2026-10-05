/**
 * Structured diagnostics sanitization (handoff C12, R10.4).
 *
 * The diagnostics surface serves the host's live generation snapshots
 * (`HarnessBootstrap.snapshot()` → GenerationSnapshot[]) sanitized through
 * `sanitizeSnapshot` — one fact source. R10.4 removed the unwired
 * placeholder family this module used to declare (metric counters and
 * installation/owner/operation projection rows no process ever produced):
 * a second shape nobody writes is a false capability claim, not a surface.
 * Authorization for the endpoint lives in the API route
 * (platformVisibility); sanitization is redaction, never authorization.
 */

/**
 * Redact values that must never leave the process: functions, handles,
 * credentials, absolute paths. Sanitization is structural — a snapshot built
 * through this helper cannot accidentally serialize a live object.
 */
export function sanitizeSnapshot(value: unknown, depth = 0): unknown {
  if (depth > 8) return '(max-depth)';
  if (typeof value === 'function') return '(function)';
  if (typeof value === 'symbol') return '(symbol)';
  if (typeof value === 'string') return redactPaths(value);
  if (
    typeof value === 'bigint' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  )
    return value;
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map((item) => sanitizeSnapshot(item, depth + 1));
  if (value instanceof Map) return '(map)';
  if (value instanceof Set) return '(set)';
  if (value instanceof Error) return { name: value.name, message: redactPaths(value.message) };
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/credential|secret|token|password|apikey/i.test(key)) {
      out[key] = '(redacted)';
      continue;
    }
    out[key] = sanitizeSnapshot(item, depth + 1);
  }
  return out;
}

const absolutePathPattern = /(?:^|[\s"'(=])(\/(?:Users|home|root|tmp|var|private)\/[^\s"',)]+)/g;

function redactPaths(text: string): string {
  return text.replace(absolutePathPattern, (match, path: string) => match.replace(path, '(path)'));
}
