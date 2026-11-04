import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { apiGet } from '@keeco/shared/api/client';
import type { WhiteboardListRow } from '../model';

export interface WhiteboardLibraryPosition {
  pages: number;
  scrollTop: number;
  focusedId?: string;
}
type Page = { items: WhiteboardListRow[]; nextCursor: string | null };

export function useWhiteboardLibrary(
  enabled: boolean,
  position: RefObject<WhiteboardLibraryPosition>
) {
  const [items, setItems] = useState<WhiteboardListRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const busy = useRef(false);
  const failedCursor = useRef<string | undefined>(undefined);
  const [revision, setRevision] = useState(0);
  const load = useCallback(
    async (cursor?: string) => {
      if (busy.current || !enabled) return;
      const current = generation.current;
      busy.current = true;
      setLoading(true);
      setError('');
      failedCursor.current = cursor;
      try {
        const rows: WhiteboardListRow[] = [];
        let next = cursor;
        let loaded = 0;
        let page: Page;
        do {
          page = await apiGet<Page>('/api/v1/whiteboards/page', {
            query: { limit: 50, ...(next ? { cursor: next } : {}) },
            inheritTenantScope: false
          });
          if (generation.current !== current) return;
          rows.push(...page.items);
          next = page.nextCursor ?? undefined;
          loaded++;
        } while (!cursor && next && loaded < position.current.pages);
        setItems((previous) => [
          ...new Map([...(cursor ? previous : []), ...rows].map((row) => [row.id, row])).values()
        ]);
        setNextCursor(page.nextCursor);
        position.current.pages = cursor ? position.current.pages + 1 : loaded;
        failedCursor.current = undefined;
      } catch (cause) {
        if (generation.current !== current) return;
        if (
          cause instanceof Error &&
          'status' in cause &&
          [401, 403].includes(Number(cause.status))
        ) {
          setItems([]);
          setNextCursor(null);
          position.current.pages = 1;
          failedCursor.current = undefined;
        }
        setError(cause instanceof Error ? cause.message : '读取白板失败，请重试。');
      } finally {
        if (generation.current === current) {
          busy.current = false;
          setLoading(false);
        }
      }
    },
    [enabled, position]
  );
  useEffect(() => {
    if (enabled) void load();
    return () => {
      generation.current++;
      busy.current = false;
    };
  }, [enabled, load, revision]);
  return {
    items,
    nextCursor,
    loading,
    error,
    more: () => nextCursor && load(nextCursor),
    retry: () => load(failedCursor.current),
    refresh: () => setRevision((value) => value + 1)
  };
}
