import { readWorkspaceLayout, writeWorkspaceLayout } from './workspaceTabStorage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PreviewFile } from '../../shared/agent/OfficePreview';
import type { FileEntry } from './FileEntries';
import { fileEntryKey } from './FileOpenContext';

export type SessionTool =
  | 'artifacts'
  | 'changes'
  | 'highlights'
  | 'goals'
  | 'participants'
  | 'fork';
/** A pinned saved revision shown read-only beside the current editor. The key
 *  never collides with the editable document tab, so history never replaces it. */
export type SnapshotTab = {
  key: string;
  kind: 'snapshot';
  title: string;
  documentId: string;
  version: number;
  digest: string;
  name: string;
  format?: string;
};
export const snapshotTabKey = (documentId: string, version: number) =>
  `snapshot:${documentId}:v${version}`;
export type SessionTab =
  | { key: string; kind: SessionTool | 'start'; title: string }
  | { key: string; kind: 'document'; title: string; file: PreviewFile }
  | { key: string; kind: 'file'; title: string; entry: FileEntry }
  | { key: string; kind: 'project-file'; title: string; projectId: string; path: string }
  | { key: string; kind: 'git'; title: string; projectId: string }
  | { key: string; kind: 'artifact'; title: string; resourceId: string; versionRef: string }
  | SnapshotTab;
export const sessionToolNames: Record<SessionTool, string> = {
  artifacts: '文件',
  changes: '产物与变更',
  highlights: '收藏夹',
  goals: '目标与续行',
  participants: '参与与权限',
  fork: '会话分支'
};
export function documentTabKey(file: PreviewFile) {
  return fileEntryKey({
    kind: file.documentId ? 'document' : 'attachment',
    id: file.documentId || file.attachmentId || ''
  });
}

/** Keys identify local UI tabs only. All resource identities come from the server. */
export function useWorkspaceTabs(scope: string, persist = false) {
  const initial = useMemo(() => {
    const layout = persist ? readWorkspaceLayout(scope) : undefined;
    return {
      scope,
      tabs: [] as SessionTab[],
      active: null as string | null,
      full: false,
      ratio: undefined as number | undefined,
      compare: null as string | null,
      ...layout,
      restored: Boolean(layout),
      closed: [] as { tab: SessionTab; index: number; order: string[] }[]
    };
  }, [scope, persist]);
  const [state, setState] = useState(initial);
  const current = state.scope === scope ? state : initial;
  useEffect(() => {
    setState((previous) => (previous.scope === scope ? previous : initial));
  }, [scope, initial]);
  useEffect(() => {
    if (persist && state.scope === scope)
      writeWorkspaceLayout(scope, {
        tabs: state.tabs,
        active: state.active,
        full: state.full,
        ratio: state.ratio,
        compare: state.compare
      });
  }, [persist, scope, state]);
  const sequence = useRef(0);
  const open = useCallback(
    (tab: SessionTab, full?: boolean) => {
      setState((previous) => {
        const base = previous.scope === scope ? previous : initial;
        return {
          ...base,
          tabs: base.tabs.some((item) => item.key === tab.key)
            ? base.tabs.map((item) => (item.key === tab.key ? tab : item))
            : [...base.tabs, tab],
          closed: base.closed.filter((item) => item.tab.key !== tab.key),
          active: tab.key,
          full: full ?? base.full
        };
      });
    },
    [scope, initial]
  );
  const openTool = useCallback(
    (kind: SessionTool) => open({ key: kind, kind, title: sessionToolNames[kind] }),
    [open]
  );
  /** Adds or refreshes a tab without taking selection, so a read-only compare
   *  pane can appear beside the active editor without interrupting it. */
  const openBackground = useCallback(
    (tab: SessionTab) => {
      setState((previous) => {
        const base = previous.scope === scope ? previous : initial;
        return {
          ...base,
          tabs: base.tabs.some((item) => item.key === tab.key)
            ? base.tabs.map((item) => (item.key === tab.key ? tab : item))
            : [...base.tabs, tab],
          closed: base.closed.filter((item) => item.tab.key !== tab.key)
        };
      });
    },
    [scope, initial]
  );
  const newTab = useCallback(
    (full = false) => {
      let key: string;
      do {
        key = `start:${++sequence.current}`;
      } while (current.tabs.some((tab) => tab.key === key));
      open({ key, kind: 'start', title: '新标签页' }, full);
    },
    [open, current.tabs]
  );
  const hide = useCallback(
    () => setState((previous) => ({ ...previous, active: null, full: false })),
    []
  );
  const hideIfActive = useCallback(
    (key: string) =>
      setState((previous) =>
        previous.active === key ? { ...previous, active: null, full: false } : previous
      ),
    []
  );
  const rename = useCallback(
    (key: string, title: string) =>
      setState((previous) =>
        previous.tabs.some((tab) => tab.key === key && tab.title !== title)
          ? {
              ...previous,
              tabs: previous.tabs.map((tab) => (tab.key === key ? { ...tab, title } : tab))
            }
          : previous
      ),
    []
  );
  const select = useCallback(
    (key: string) =>
      setState((previous) =>
        previous.tabs.some((tab) => tab.key === key) ? { ...previous, active: key } : previous
      ),
    []
  );
  const closeMany = useCallback(
    (keys: string[]) =>
      setState((previous) => {
        const closing = new Set(keys);
        const index = previous.tabs.findIndex((tab) => tab.key === previous.active);
        const tabs = previous.tabs.filter((tab) => !closing.has(tab.key));
        const next =
          previous.tabs.slice(index + 1).find((tab) => !closing.has(tab.key)) ?? tabs.at(-1);
        const active =
          previous.active && closing.has(previous.active) ? (next?.key ?? null) : previous.active;
        const removed = previous.tabs.flatMap((tab, index) =>
          closing.has(tab.key) ? [{ tab, index, order: previous.tabs.map((item) => item.key) }] : []
        );
        if (!removed.length) return previous;
        const closed = [
          ...previous.closed.filter((item) => !closing.has(item.tab.key)),
          ...removed
        ].slice(-30);
        return {
          ...previous,
          tabs,
          active,
          closed,
          full: active ? previous.full : false,
          // The compare pane shows one of the tabs; it cannot outlive its tab.
          compare: previous.compare && closing.has(previous.compare) ? null : previous.compare
        };
      }),
    []
  );
  const close = useCallback((key: string) => closeMany([key]), [closeMany]);
  const reorder = useCallback((key: string, target: string, after = false) => {
    setState((previous) => {
      const tab = previous.tabs.find((item) => item.key === key);
      if (!tab || key === target || !previous.tabs.some((item) => item.key === target))
        return previous;
      const tabs = previous.tabs.filter((item) => item.key !== key);
      tabs.splice(tabs.findIndex((item) => item.key === target) + Number(after), 0, tab);
      return { ...previous, tabs };
    });
  }, []);
  const lastClosed = current.closed.at(-1);
  const restoreClosed = useCallback(
    (entry: { tab: SessionTab; index: number; order: string[] }) => {
      setState((previous) => {
        if (previous.scope !== scope) return previous;
        const tabs = previous.tabs.filter((tab) => tab.key !== entry.tab.key);
        {
          const right = entry.order
            .slice(entry.index + 1)
            .find((key) => tabs.some((tab) => tab.key === key));
          const left = entry.order
            .slice(0, entry.index)
            .reverse()
            .find((key) => tabs.some((tab) => tab.key === key));
          const index = right
            ? tabs.findIndex((tab) => tab.key === right)
            : left
              ? tabs.findIndex((tab) => tab.key === left) + 1
              : Math.min(entry.index, tabs.length);
          tabs.splice(index, 0, entry.tab);
        }
        return {
          ...previous,
          tabs,
          active: entry.tab.key,
          closed: previous.closed.filter((item) => item.tab.key !== entry.tab.key)
        };
      });
    },
    [scope]
  );
  const setRatio = useCallback(
    (ratio?: number) => setState((previous) => ({ ...previous, ratio })),
    []
  );
  /** Shows an existing tab beside the primary pane. The primary session stays
   *  untouched: comparing never activates, saves or closes anything. */
  const openCompare = useCallback((key: string) => {
    setState((previous) =>
      previous.tabs.some((tab) => tab.key === key) && previous.compare !== key
        ? { ...previous, compare: key }
        : previous
    );
  }, []);
  const closeCompare = useCallback(() => {
    setState((previous) => (previous.compare ? { ...previous, compare: null } : previous));
  }, []);
  const toggleFull = useCallback(
    () => setState((previous) => ({ ...previous, full: !previous.full })),
    []
  );
  const onKeyDown = useCallback(
    (event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'preventDefault'>) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        ['b', 'f'].includes(event.key.toLowerCase())
      ) {
        event.preventDefault();
        newTab(event.key.toLowerCase() === 'f');
      }
    },
    [newTab]
  );
  return {
    ...current,
    open,
    openBackground,
    openTool,
    newTab,
    hide,
    hideIfActive,
    rename,
    select,
    close,
    closeMany,
    reorder,
    lastClosed,
    restoreClosed,
    toggleFull,
    setRatio,
    openCompare,
    closeCompare,
    onKeyDown
  };
}
