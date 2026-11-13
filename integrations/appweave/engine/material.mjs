/** Recursively redact body fields AND headers; the upstream JSON redactor alone excludes headers. */
export async function redactMaterial(upstream, text, path, strictJson = false) {
  const { redactJson, redactUrl, isSensitiveHeader } = await upstream.module(
    'context-model/src/evidence/redactor.ts'
  );
  const cleanUrl = (text) =>
    text.replace(/https?:\/\/[^\s"<>]+/g, (value) => {
      try {
        const url = new URL(value);
        url.username = '';
        url.password = '';
        return redactUrl(url.href).value;
      } catch {
        return '[invalid URL]';
      }
    });
  const headerNames = new Set([
    'authorization',
    'cookie',
    'set-cookie',
    'proxy-authorization',
    'x-api-key',
    'x-auth-token'
  ]);
  const walk = (value, headers = false) => {
    if (typeof value === 'string') return cleanUrl(value);
    if (Array.isArray(value)) return value.map((item) => walk(item, headers));
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          (headers || headerNames.has(key.toLowerCase())) && isSensitiveHeader(key)
            ? '***REDACTED***'
            : walk(item, /headers$/i.test(key))
        ])
      );
    return value;
  };
  try {
    const parsed = path.endsWith('.jsonl')
      ? text
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : JSON.parse(text);
    return JSON.stringify(walk(redactJson(parsed).value), null, 2);
  } catch (_error) {
    if (strictJson) throw Error('appweave_evidence_json_required', { cause: _error });
    return cleanUrl(text);
  }
}
