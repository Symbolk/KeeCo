import { type UseQueryOptions } from '@tanstack/react-query';
import type { ApiError, ListResponse } from '@keeco/shared/api';

// ---- helpers ----

/** Unwrap the `{data: [...]}` list envelope into a plain array (default []). */
export function unwrap<T>(res: ListResponse<T> | undefined): T[] {
  return res?.data ?? [];
}

export type QueryOpts<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;
