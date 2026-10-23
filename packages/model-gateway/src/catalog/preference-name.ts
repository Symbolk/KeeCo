import { localizedTextSchema, type AssetText } from '@keeco/contracts';
/** Versioned encoding in the existing TEXT column; legacy literal names stay readable. */
export function encodePreferenceName(value: AssetText | null): string | null {
  return value && typeof value === 'object'
    ? JSON.stringify({ schema: 'keeco.model-preference-name/v1', text: value })
    : value;
}
export function decodePreferenceName(value: unknown): AssetText | null {
  if (value == null) return null;
  const text = String(value);
  try {
    const parsed = JSON.parse(text);
    if (parsed?.schema === 'keeco.model-preference-name/v1') {
      const result = localizedTextSchema(200).safeParse(parsed.text);
      if (result.success) return result.data;
    }
  } catch {
    /* Historical names are literal text. */
  }
  return text;
}
