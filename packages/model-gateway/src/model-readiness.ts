import { isProviderHttpError } from '@keeco/model-adapters';
import { CatalogError } from './catalog/types.js';

export function modelCheckRequest(signal: AbortSignal) {
  return {
    requestedOutputTokens: 256,
    generate: {
      transcript: [{ role: 'user', content: 'Reply with OK only.' }],
      tools: [],
      stream: false,
      signal
    }
  };
}

/** Only typed diagnostic codes and HTTP statuses may cross the setup boundary. */
export async function modelCheckResult(check: () => Promise<void>) {
  try {
    await check();
    return { status: 'available' as const };
  } catch (cause) {
    if (isProviderHttpError(cause))
      return {
        status: 'unavailable' as const,
        failure: {
          code: cause.code,
          ...(cause.status >= 400 && cause.status <= 599 ? { status: cause.status } : {})
        }
      };
    if (cause instanceof Error && cause.name === 'TimeoutError')
      return { status: 'unavailable' as const, failure: { code: 'provider_timeout' } };
    if (cause instanceof CatalogError)
      return { status: 'unavailable' as const, failure: { code: cause.code } };
    return { status: 'unavailable' as const };
  }
}
