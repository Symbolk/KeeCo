import { useCallback } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

/** Keep browsing choices with the route so detail navigation and reload can restore them. */
export function useCatalogBrowseState<Sort extends string>(
  sorts: readonly Sort[],
  defaultLayout: 'list' | 'grid' = 'list'
) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const update = useCallback(
    (key: string, value: string, fallback: string) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value === fallback) next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true, state: location.state }
      );
    },
    [setParams, location.state]
  );
  const requestedSort = params.get('sort');
  return {
    search: params.get('keyword') ?? '',
    setSearch: (value: string) => update('keyword', value, ''),
    tag: params.get('tag') ?? 'all',
    setTag: useCallback((value: string) => update('tag', value, 'all'), [update]),
    sort: sorts.find((value) => value === requestedSort) ?? sorts[0]!,
    setSort: (value: Sort) => update('sort', value, sorts[0]!),
    layout:
      params.get('layout') === 'grid'
        ? ('grid' as const)
        : params.get('layout') === 'list'
          ? ('list' as const)
          : defaultLayout,
    setLayout: (value: 'list' | 'grid') => update('layout', value, defaultLayout)
  };
}
