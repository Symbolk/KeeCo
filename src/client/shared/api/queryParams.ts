import type { TableQueryParams } from '@keeco/shared/api/types';

export function asQuery(params?: object) {
  return params as Record<string, string | number | boolean | undefined | null> | undefined;
}

export function asTableQuery<T extends TableQueryParams>(params?: T) {
  if (!params) return undefined;
  const { page, pageSize, ...filters } = params;
  return asQuery({
    ...filters,
    limit: pageSize,
    offset: pageSize && page ? (page - 1) * pageSize : undefined
  });
}
