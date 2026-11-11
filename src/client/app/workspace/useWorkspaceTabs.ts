import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { RepositoryComparisonReference } from '@keeco/contracts';
import type { WorkspaceResourceTab } from './workspaceResourceRegistry';
import type { PluginWorkspaceTab } from '@keeco/shared/pluginUI/workspace';
import { readWorkspaceLayout, writeWorkspaceLayout } from './workspaceTabStorage';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PreviewFile } from '@keeco/plugins/builtin/office/client/OfficePreview';
import type { FileEntry } from './FileEntries';
import { fileEntryKey, projectFileTabKey } from '../../shared/pluginUI/fileNavigation';
import type { EditorScopeContinuation } from '@keeco/plugins/builtin/office/client/editorDraftStorage';
import type { RepositoryReviewReference } from '@keeco/contracts';

export type SessionTool = 'changes' | 'goals' | 'participants' | 'fork' | 'browser' | 'computer';
export interface PersonalFilesView {
  folderId: string;
  layout: 'grid' | 'list';
}
export type SessionTab =
  | WorkspaceResourceTab
  | PluginWorkspaceTab
  | {
      key: string;
      kind: 'repository-comparison';
      title: string;
      reference: RepositoryComparisonReference;
    }
  | { key: string; kind: 'repository-review'; title: string; reference: RepositoryReviewReference }
  | { key: string; kind: 'whiteboard'; title: string; boardId?: string }
  | { key: string; kind: SessionTool | 'start'; title: string }
  | {
      key: string;
      kind: 'interaction-resource';
      title: string;
      resourceId: string;
      resourceKind: 'browser' | 'computer';
    }
  | { key: string; kind: 'document'; title: string; file: PreviewFile }
  | { key: string; kind: 'file'; title: string; entry: FileEntry }
  | {
      key: string;
      kind: 'project-file';
      title: string;
      projectId: string;
      path: string;
      preview?: boolean;
    }
  | {
      key: string;
      kind: 'git' | 'project-files' | 'project-environment';
      title: string;
      projectId: string;
    }
  | { key: string; kind: 'project-reference'; title: string; projectId: string; materialId: string }
  | { key: string; kind: 'artifact'; title: string; resourceId: string; versionRef: string };
export const sessionToolNames: Record<SessionTool, string> = {
  get changes() {
    return interfaceCopy('产物与变更');
  },
  get goals() {
    return interfaceCopy('目标与续行');
  },
  get participants() {
    return interfaceCopy('参与与权限');
  },
  get fork() {
    return interfaceCopy('会话分支');
  },
  get browser() {
    return interfaceCopy('浏览器');
  },
  computer: 'Computer Use'
};
export function documentTabKey(file: PreviewFile) {
  return fileEntryKey({
    kind: file.documentId ? 'document' : 'attachment',
    id: file.documentId || file.attachmentId || ''
  });
}

/** Authority IDs win. An unresolved import alias may join its resolved document. */
function sameDocumentTab(left: SessionTab, right: SessionTab): boolean {
  if (left.kind !== 'document' || right.kind !== 'document') return false;
  if (left.file.documentId && right.file.documentId)
    return left.file.documentId === right.file.documentId;
  return Boolean(left.file.attachmentId && left.file.attachmentId === right.file.attachmentId);
}

/** Keys identify local UI tabs only. All resource identities come from the server. */
export function useWorkspaceTabs(
  scope: string,
  persist = false,
  continuation?: EditorScopeContinuation,
  restoreActive = true
) {
  useInterfaceLanguage();
  const scopeToken = useMemo(() => ({}), [scope]);
  const liveScopeToken = useRef<object | null>(scopeToken);
  liveScopeToken.current = scopeToken;
  useLayoutEffect(() => {
    liveScopeToken.current = scopeToken;
    return () => {
      liveScopeToken.current = null;
    };
  }, [scopeToken]);
  const isCurrent = useCallback(() => liveScopeToken.current === scopeToken, [scopeToken]);
  const initial = useMemo(() => {
    const layout = persist ? readWorkspaceLayout(scope) : undefined;
    return {
      scope,
      scopeToken,
      tabs: [] as SessionTab[],
      active: null as string | null,
      lastActive: undefined as string | undefined,
      full: false,
      ratio: undefined as number | undefined,
      ...layout,
      // Session visits retain their resources without expanding the right pane.
      // First-message admission continues an already visible workspace.
      ...(!restoreActive && continuation?.to !== scope
        ? { active: null, full: false, lastActive: layout?.active ?? layout?.lastActive }
        : {}),
      restored: Boolean(layout),
      closed: [] as { tab: SessionTab; index: number; order: string[] }[],
      adopted: continuation ? [continuation.key] : ([] as string[])
    };
  }, [scope, scopeToken, persist, continuation?.key, restoreActive]);
  const [state, setState] = useState(initial);
  const newContinuation =
    continuation !== undefined &&
    continuation.to === scope &&
    !state.adopted.includes(continuation.key);
  if (state.scope !== scope || state.scopeToken !== scopeToken || newContinuation) {
    const carry = newContinuation && continuation.from === state.scope;
    const adopted = newContinuation ? [...state.adopted, continuation.key] : state.adopted;
    setState(
      state.scope === scope
        ? // Fast Refresh can invalidate the visit memo while retaining state. Rebind
          // the existing layout so new actions work and old async actions stay obsolete.
          { ...state, scopeToken, adopted }
        : carry
          ? { ...state, scope, scopeToken, restored: true, adopted }
          : { ...initial, adopted }
    );
  }
  const current = state.scope === scope ? state : initial;
  useEffect(() => {
    if (persist && state.scope === scope)
      writeWorkspaceLayout(scope, {
        tabs: state.tabs,
        active: state.active,
        lastActive: state.lastActive,
        full: state.full,
        ratio: state.ratio
      });
  }, [persist, scope, state]);
  // Async opens/close guards belong to the mounted visit, including when returning
  // to the same session. A completed operation from an earlier visit is obsolete.
  const update = useCallback(
    (updater: (previous: typeof state) => typeof state) =>
      setState((previous) => (previous.scopeToken === scopeToken ? updater(previous) : previous)),
    [scopeToken]
  );
  const sequence = useRef(0);
  const open = useCallback(
    (tab: SessionTab, full?: boolean, replacePreviewKey?: string) => {
      update((previous) => {
        const base = previous;
        const matches = (item: SessionTab) => item.key === tab.key || sameDocumentTab(item, tab);
        const existing = base.tabs.filter(matches);
        const resolved = existing.find((item) => item.kind === 'document' && item.file.documentId);
        let selected = tab.kind === 'document' && !tab.file.documentId && resolved ? resolved : tab;
        if (
          selected.kind === 'project-file' &&
          selected.preview &&
          existing.some((item) => item.kind === 'project-file' && !item.preview)
        )
          selected = { ...selected, preview: false };
        // A start page is a temporary chooser, never an extra document tab.
        const startPosition = base.tabs.findIndex(
          (item) =>
            item.key === base.active &&
            (item.kind === 'start' ||
              (tab.kind === 'interaction-resource' &&
                (item.kind === 'browser' || item.kind === 'computer')))
        );
        const tabs = base.tabs
          .filter(
            (item, index) =>
              !matches(item) &&
              (tab.kind === 'start' || item.kind !== 'start') &&
              !(tab.kind === 'interaction-resource' && index === startPosition) &&
              !(
                item.key === replacePreviewKey &&
                item.kind === 'project-file' &&
                item.preview &&
                !existing.length
              )
          )
          .map((item) =>
            tab.kind === 'project-file' &&
            tab.preview &&
            item.kind === 'project-file' &&
            item.preview
              ? { ...item, preview: false }
              : item
          );
        const position = base.tabs.findIndex(matches);
        const insertAt =
          position >= 0
            ? base.tabs
                .slice(0, position)
                .filter((item) => !matches(item) && (tab.kind === 'start' || item.kind !== 'start'))
                .length
            : startPosition >= 0
              ? Math.min(startPosition, tabs.length)
              : tabs.length;
        tabs.splice(insertAt, 0, selected);
        return {
          ...base,
          tabs,
          closed: base.closed.filter((item) => !matches(item.tab)),
          active: selected.key,
          lastActive: selected.key,
          full: full ?? base.full
        };
      });
    },
    [update]
  );
  const attach = useCallback(
    (tab: SessionTab) => {
      update((previous) => {
        if (
          previous.tabs.some((item) => item.key === tab.key) ||
          previous.closed.some((item) => item.tab.key === tab.key)
        )
          return previous;
        return {
          ...previous,
          tabs: [...previous.tabs, tab],
          active: previous.active ?? tab.key,
          lastActive: previous.lastActive ?? tab.key
        };
      });
    },
    [update]
  );
  const pin = useCallback(
    (key: string) =>
      update((previous) => ({
        ...previous,
        tabs: previous.tabs.map((tab) =>
          tab.key === key && tab.kind === 'project-file' && tab.preview
            ? { ...tab, preview: false }
            : tab
        )
      })),
    [update]
  );
  const openTool = useCallback(
    (kind: SessionTool) => open({ key: kind, kind, title: sessionToolNames[kind] }),
    [open]
  );
  const newTab = useCallback(
    (full?: boolean) => {
      update((previous) => {
        const base = previous;
        const existing = base.tabs.find((tab) => tab.kind === 'start');
        let key = existing?.key;
        if (!key) {
          do {
            key = `start:${++sequence.current}`;
          } while (base.tabs.some((tab) => tab.key === key));
        }
        const tab: SessionTab = existing ?? {
          key,
          kind: 'start',
          title: interfaceCopy('新标签页')
        };
        return {
          ...base,
          tabs: existing ? base.tabs : [...base.tabs, tab],
          active: key,
          lastActive: key,
          full: full ?? base.full
        };
      });
    },
    [update]
  );
  const hide = useCallback(
    () =>
      update((previous) => ({
        ...previous,
        lastActive: previous.active ?? previous.lastActive,
        active: null,
        full: false
      })),
    [update]
  );
  const hideIfActive = useCallback(
    (key: string) =>
      update((previous) =>
        previous.active === key
          ? { ...previous, lastActive: key, active: null, full: false }
          : previous
      ),
    [update]
  );
  const rename = useCallback(
    (key: string, title: string) =>
      update((previous) =>
        previous.tabs.some((tab) => tab.key === key && tab.title !== title)
          ? {
              ...previous,
              tabs: previous.tabs.map((tab) => (tab.key === key ? { ...tab, title } : tab))
            }
          : previous
      ),
    [update]
  );
  const updateFileEntry = useCallback(
    (entry: FileEntry) =>
      update((previous) => ({
        ...previous,
        tabs: previous.tabs.map((tab) =>
          tab.kind === 'file' && tab.key === fileEntryKey(entry)
            ? { ...tab, title: entry.name, entry }
            : tab
        )
      })),
    [update]
  );
  const moveProjectFiles = useCallback(
    (projectId: string, source: string, destination: string) =>
      update((previous) => {
        const mapping = new Map<string, string>();
        const relocate = (tab: SessionTab): SessionTab => {
          if (
            tab.kind !== 'project-file' ||
            tab.projectId !== projectId ||
            (tab.path !== source && !tab.path.startsWith(source + '/'))
          )
            return tab;
          const path = destination + tab.path.slice(source.length);
          const key = projectFileTabKey(projectId, path);
          mapping.set(tab.key, key);
          return { ...tab, key, path, title: path.split('/').at(-1) || path };
        };
        const tabs = previous.tabs.map(relocate);
        return {
          ...previous,
          tabs,
          active: previous.active ? (mapping.get(previous.active) ?? previous.active) : null,
          lastActive: previous.lastActive
            ? (mapping.get(previous.lastActive) ?? previous.lastActive)
            : undefined,
          closed: previous.closed.map((entry) => ({ ...entry, tab: relocate(entry.tab) }))
        };
      }),
    [update]
  );
  const select = useCallback(
    (key: string) =>
      update((previous) =>
        previous.tabs.some((tab) => tab.key === key)
          ? { ...previous, active: key, lastActive: key }
          : previous
      ),
    [update]
  );
  const closeMany = useCallback(
    (keys: string[]) =>
      update((previous) => {
        const closing = new Set(keys);
        const index = previous.tabs.findIndex((tab) => tab.key === previous.active);
        const tabs = previous.tabs.filter((tab) => !closing.has(tab.key));
        const next =
          previous.tabs.slice(index + 1).find((tab) => !closing.has(tab.key)) ?? tabs.at(-1);
        const active =
          previous.active && closing.has(previous.active) ? (next?.key ?? null) : previous.active;
        const removed = previous.tabs.flatMap((tab, index) =>
          closing.has(tab.key) && tab.kind !== 'start'
            ? [{ tab, index, order: previous.tabs.map((item) => item.key) }]
            : []
        );
        if (tabs.length === previous.tabs.length) return previous;
        const closed = [
          ...previous.closed.filter((item) => !closing.has(item.tab.key)),
          ...removed
        ].slice(-30);
        return {
          ...previous,
          tabs,
          active,
          closed,
          lastActive:
            active ??
            (tabs.some((tab) => tab.key === previous.lastActive)
              ? previous.lastActive
              : tabs.at(-1)?.key),
          full: active ? previous.full : false
        };
      }),
    [update]
  );
  const close = useCallback((key: string) => closeMany([key]), [closeMany]);
  const reorder = useCallback(
    (key: string, target: string, after = false) => {
      update((previous) => {
        const tab = previous.tabs.find((item) => item.key === key);
        if (!tab || key === target || !previous.tabs.some((item) => item.key === target))
          return previous;
        const tabs = previous.tabs.filter((item) => item.key !== key);
        tabs.splice(tabs.findIndex((item) => item.key === target) + Number(after), 0, tab);
        return { ...previous, tabs };
      });
    },
    [update]
  );
  const lastClosed = current.closed.at(-1);
  const restoreClosed = useCallback(
    (entry: { tab: SessionTab; index: number; order: string[] }) => {
      update((previous) => {
        if (previous.scope !== scope) return previous;
        const existing = previous.tabs.find((tab) => sameDocumentTab(tab, entry.tab));
        const restoredTab = existing ?? entry.tab;
        const tabs = previous.tabs.filter(
          (tab) => tab.key !== entry.tab.key && tab.key !== existing?.key && tab.kind !== 'start'
        );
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
          tabs.splice(index, 0, restoredTab);
        }
        return {
          ...previous,
          tabs,
          active: restoredTab.key,
          lastActive: restoredTab.key,
          closed: previous.closed.filter((item) => item.tab.key !== entry.tab.key)
        };
      });
    },
    [scope, update]
  );
  const setRatio = useCallback(
    (ratio?: number) => update((previous) => ({ ...previous, ratio })),
    [update]
  );
  const toggleFull = useCallback(
    () => update((previous) => ({ ...previous, full: !previous.full })),
    [update]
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
    isCurrent,
    open,
    attach,
    pin,
    openTool,
    resumeKey: current.active ?? current.lastActive ?? current.tabs.at(-1)?.key,
    newTab,
    hide,
    hideIfActive,
    rename,
    updateFileEntry,
    moveProjectFiles,
    select,
    close,
    closeMany,
    reorder,
    lastClosed,
    restoreClosed,
    toggleFull,
    setRatio,
    onKeyDown
  };
}
