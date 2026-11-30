const VERSION_SEGMENT = /\/v\d+(?:[a-z]+\d*)?$/i;

/** Same version rule as the model adapter base. A numbered preview such as v1beta1 stays intact. */
export function versionedSpeechBase(baseUrl: string, fallback = '/v1'): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return VERSION_SEGMENT.test(trimmed) ? trimmed : `${trimmed}${fallback}`;
}
