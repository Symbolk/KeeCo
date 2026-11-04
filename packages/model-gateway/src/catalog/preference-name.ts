import { localizedText } from '@keeco/contracts';
/** Stored fallback is the model's standard name. The live view reads model i18n. */
export function encodePreferenceName(value: string | null): string | null {
  return value;
}
export function decodePreferenceName(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value);
  try {
    const parsed = JSON.parse(text);
    if (parsed?.schema === 'keeco.model-preference-name/v1') return localizedText(parsed.text);
  } catch {
    /* Historical literal names. */
  }
  return text;
}
