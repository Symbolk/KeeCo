import { ProviderHttpError } from './errors.js';

/** Capacity bounds an explicit generation allowance. Ordinary optional protocols omit it. */
export function resolveOutputAllowance(
  capacity: number | null | undefined,
  ...budgets: (number | undefined)[]
): number | undefined {
  if (capacity != null && (!Number.isSafeInteger(capacity) || capacity < 1))
    throw new ProviderHttpError('provider_invalid_response', 0, 'Invalid model output capacity.');
  const requested = budgets.filter((value): value is number => value !== undefined);
  if (requested.some((value) => !Number.isSafeInteger(value) || value < 1))
    throw new ProviderHttpError(
      'provider_invalid_response',
      0,
      'Invalid request output allowance.'
    );
  return requested.length ? Math.min(capacity ?? Infinity, ...requested) : undefined;
}
