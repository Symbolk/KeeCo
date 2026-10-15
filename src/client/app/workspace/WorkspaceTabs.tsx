import { FileEditingTab, useDirtyFileTabs } from '../../shared/agent/FileEditingState';
import { useTabReorder } from './useTabReorder';
import { tabCloseMenu, tabCloseTargets, type TabCloseAction } from './workspaceTabActions';
import {
  EditorActionBar,
  EditorTab,
  EditorTabAction,
  EditorTabHeader,
  EditorTabList,
  EditorTabMenu
} from '@keeco/components/advanced';
import { SplitHandle } from '@keeco/components/basic';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Bookmark,
  Columns2,
  Files,
  FileDiff,
  FileText,
  GitBranch,
  History,
  Maximize2,
  Minimize2,
  Plus,
  Target,
  Users,
  X
} from 'lucide-react';
import type { OfficePreviewResize } from '../../shared/agent/OfficePreview';
import { type SessionTab, type SessionTool } from './useWorkspaceTabs';
import '../session/SessionTabs.css';
import { WorkspaceNewTabButton } from './WorkspaceNewTabButton';

const toolIcons = {
  artifacts: Files,
  changes: FileDiff,
  highlights: Bookmark,
  goals: Target,
  participants: Users,
  fork: GitBranch
};
export function WorkspaceTabs({
  tabs,
  active,
  full,
  resize,
  compare,
  compareResize,
  onCompare,
  onSelect,
  onClose,
  onCloseMany,
  onOpen,
  onReopen,
  onReorder,
  onHide,
  onNew,
  onToggleFull,
  renderTab,
  documentPane,
  documentTabKey,
  hideLabel = '收起标签页'
}: {
  tabs: SessionTab[];
  active: string | null;
  full: boolean;
  resize?: OfficePreviewResize;
  /** Tab shown beside the primary pane; it shares the same sessions without
   *  becoming the active tab. */
  compare?: string | null;
  compareResize?: OfficePreviewResize;
  onCompare?: (key: string | null) => void;
  onSelect: (key: string) => void | boolean | Promise<void | boolean>;
  onClose: (key: string) => void | boolean | Promise<void | boolean>;
  onCloseMany?: (keys: string[]) => void | boolean | Promise<void | boolean>;
  onOpen?: () => void;
  onReopen?: () => void;
  onReorder?: (key: string, target: string, after: boolean) => void;
  onHide: () => void;
  onNew?: (full?: boolean) => void;
  onToggleFull?: () => void;
  renderTab: (tab: SessionTab, actionsContainer: HTMLElement | null) => ReactNode;
  documentPane: ReactNode | ((actionsContainer: HTMLElement | null) => ReactNode);
  documentTabKey?: string;
  hideLabel?: string;
}) {
  const id = useId();
  const tabList = useRef<HTMLDivElement>(null);
  const dirtyTabs = useDirtyFileTabs();
  const sorting = useTabReorder(tabList, onReorder);
  const [overflow, setOverflow] = useState(false);
  const closing = useRef(false);
  const closedFocus = useRef<string | null>(null);
  const tabKeys = tabs.map((tab) => tab.key).join('\n');
  useEffect(() => {
    const list = tabList.current;
    if (!list) return;
    const reveal = () => {
      setOverflow(list.scrollWidth > list.clientWidth + 1);
      list
        .querySelector<HTMLElement>('[aria-selected="true"]')
        ?.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    reveal();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    observer?.observe(list);
    return () => observer?.disconnect();
  }, [active, full, resize?.width, tabKeys]);
  useEffect(() => {
    if (closedFocus.current && !tabs.some((tab) => tab.key === closedFocus.current)) {
      tabList.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
      closedFocus.current = null;
    }
  }, [tabs]);
  const close = async (key: string, action: TabCloseAction = 'close') => {
    if (closing.current) return;
    const keys = tabCloseTargets(tabs, key, action);
    if (!keys.length) return;
    closing.current = true;
    if (active && keys.includes(active)) closedFocus.current = active;
    else if (tabList.current?.contains(document.activeElement)) closedFocus.current = key;
    try {
      if (onCloseMany) await onCloseMany(keys);
      else for (const item of keys) if ((await onClose(item)) === false) break;
    } finally {
      closing.current = false;
    }
  };
  const [documentActions, setDocumentActions] = useState<HTMLDivElement | null>(null);
  const [fileActions, setFileActions] = useState<Record<string, HTMLDivElement | null>>({});
  const actionRefs = useRef(new Map<string, (node: HTMLDivElement | null) => void>());
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    drag.current = null;
    setResizing(false);
  }, [active, full]);
  const comparePane = useRef<HTMLElement>(null);
  const compareTab =
    compare && !full
      ? tabs.find((tab) => tab.key === compare && tab.kind !== 'document')
      : undefined;
  const closeCompare = () => {
    onCompare?.(null);
    // The pane swallowed keyboard focus; return it to the selected tab.
    tabList.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };
  const compareDrag = useRef<{ x: number; width: number } | null>(null);
  const [compareResizing, setCompareResizing] = useState(false);
  useEffect(() => {
    compareDrag.current = null;
    setCompareResizing(false);
  }, [compare]);
  return (
    <aside
      className="sess-tabs"
      aria-label="会话协作标签页"
      hidden={!active}
      data-resizing={resizing}
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.shiftKey &&
          event.key.toLowerCase() === 't' &&
          onReopen
        ) {
          event.preventDefault();
          event.stopPropagation();
          onReopen();
        }
      }}
    >
      {resize && !full ? (
        <SplitHandle
          aria-label="调整对话与标签页宽度"
          aria-orientation="vertical"
          aria-valuemin={resize.min}
          aria-valuemax={resize.max}
          aria-valuenow={resize.width}
          title="拖动调整宽度；双击恢复默认比例"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            drag.current = { x: event.clientX, width: resize.width };
            setResizing(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (drag.current)
              resize.onResize(
                Math.max(
                  resize.min,
                  Math.min(resize.max, drag.current.width - event.clientX + drag.current.x)
                )
              );
          }}
          onPointerUp={(event) => {
            drag.current = null;
            setResizing(false);
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setResizing(false);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setResizing(false);
          }}
          onDoubleClick={resize.onReset}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 80 : 24;
            const next =
              event.key === 'ArrowLeft'
                ? resize.width + step
                : event.key === 'ArrowRight'
                  ? resize.width - step
                  : event.key === 'Home'
                    ? resize.min
                    : event.key === 'End'
                      ? resize.max
                      : undefined;
            if (next !== undefined) {
              event.preventDefault();
              resize.onResize(Math.max(resize.min, Math.min(resize.max, next)));
            }
          }}
        />
      ) : null}
      <EditorTabHeader>
        <EditorTabList ref={tabList} aria-label="协作内容">
          {tabs.map((tab, index) => {
            const Icon =
              tab.kind in toolIcons
                ? toolIcons[tab.kind as SessionTool]
                : tab.kind === 'start'
                  ? Plus
                  : tab.kind === 'snapshot'
                    ? History
                    : FileText;
            return (
              <EditorTabMenu
                key={tab.key}
                trigger={['contextMenu']}
                menu={{
                  items: [
                    ...(onNew ? [{ key: 'new', label: '新建标签页' }] : []),
                    ...(onOpen ? [{ key: 'open', label: '打开文件…' }] : []),
                    ...(onReopen ? [{ key: 'reopen', label: '重新打开已关闭的标签页' }] : []),
                    ...(onCompare && tab.kind !== 'start' && compare !== tab.key
                      ? [{ key: 'compare', label: '在对照窗格打开' }]
                      : []),
                    ...tabCloseMenu(tabs, tab.key)
                  ],
                  onClick: ({ key }) =>
                    key === 'new'
                      ? onNew?.()
                      : key === 'reopen'
                        ? onReopen?.()
                        : key === 'open'
                          ? onOpen?.()
                          : key === 'compare'
                            ? onCompare?.(tab.key)
                            : void close(tab.key, key as TabCloseAction)
                }}
              >
                <EditorTab
                  title={tab.title}
                  dirty={dirtyTabs.has(tab.key)}
                  data-tab-key={tab.key}
                  data-drop={
                    sorting.indicator?.key === tab.key
                      ? sorting.indicator.after
                        ? 'after'
                        : 'before'
                      : undefined
                  }
                  {...sorting.handlers(tab.key)}
                  onClickCapture={(event) => {
                    if (event.detail > 0 && sorting.suppressClick.current) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                  icon={<Icon size={15} />}
                  selected={active === tab.key}
                  onClose={() => void close(tab.key)}
                  tabProps={{
                    id: `${id}-tab-${index}`,
                    'aria-controls': `${id}-panel-${index}`,
                    tabIndex: active === tab.key ? 0 : -1,
                    onClick: () => {
                      void onSelect(tab.key);
                    },
                    onKeyDown: async (event) => {
                      if (
                        event.altKey &&
                        event.shiftKey &&
                        ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
                        onReorder
                      ) {
                        event.preventDefault();
                        const target = tabs[index + (event.key === 'ArrowLeft' ? -1 : 1)];
                        if (target) onReorder(tab.key, target.key, event.key === 'ArrowRight');
                        return;
                      }
                      const next =
                        event.key === 'ArrowRight'
                          ? (index + 1) % tabs.length
                          : event.key === 'ArrowLeft'
                            ? (index + tabs.length - 1) % tabs.length
                            : event.key === 'Home'
                              ? 0
                              : event.key === 'End'
                                ? tabs.length - 1
                                : undefined;
                      if (next !== undefined) {
                        event.preventDefault();
                        if ((await onSelect(tabs[next]!.key)) === false) return;
                        document.getElementById(`${id}-tab-${next}`)?.focus();
                      }
                      if (event.key === 'Delete') {
                        event.preventDefault();
                        void close(tab.key);
                      }
                    }
                  }}
                />
              </EditorTabMenu>
            );
          })}
        </EditorTabList>
        {(onNew || onOpen || overflow) && (
          <WorkspaceNewTabButton
            onNew={onNew}
            onOpen={onOpen}
            onReopen={onReopen}
            dirtyTabs={dirtyTabs}
            allTabs={tabs}
            onClose={active ? (action) => void close(active, action) : undefined}
            tabs={overflow ? tabs : []}
            active={active}
            onSelect={onSelect}
          />
        )}
        {onToggleFull && (
          <EditorTabAction
            htmlType="button"
            aria-label={full ? '恢复左右分栏' : '展开为完整视图'}
            title={full ? '恢复左右分栏' : '完整视图'}
            onClick={onToggleFull}
          >
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </EditorTabAction>
        )}
        <EditorTabAction
          htmlType="button"
          aria-label={hideLabel}
          title={hideLabel}
          onClick={onHide}
        >
          <X size={17} />
        </EditorTabAction>
      </EditorTabHeader>
      <div className="sess-tab-body">
        <div className="sess-tab-main">
          <EditorActionBar
            ref={setDocumentActions}
            role="toolbar"
            aria-label="文档操作"
            hidden={
              active !== documentTabKey ||
              !tabs.some((tab) => tab.key === active && tab.kind === 'document')
            }
          />
          {tabs
            .filter(
              (tab) =>
                tab.kind === 'file' ||
                tab.kind === 'artifact' ||
                tab.kind === 'project-file' ||
                tab.kind === 'git'
            )
            .map((tab) => {
              if (!actionRefs.current.has(tab.key))
                actionRefs.current.set(tab.key, (node) => {
                  setFileActions((current) =>
                    current[tab.key] === node ? current : { ...current, [tab.key]: node }
                  );
                });
              return (
                <EditorActionBar
                  key={tab.key}
                  ref={actionRefs.current.get(tab.key)}
                  role="toolbar"
                  aria-label="文件操作"
                  hidden={active !== tab.key}
                />
              );
            })}
          {tabs.map((tab, index) =>
            tab.kind !== 'document' ? (
              <div
                className="sess-tab-panel"
                role="tabpanel"
                id={`${id}-panel-${index}`}
                aria-labelledby={`${id}-tab-${index}`}
                hidden={active !== tab.key}
                key={tab.key}
              >
                <FileEditingTab tabKey={tab.key}>
                  {renderTab(tab, fileActions[tab.key] ?? null)}
                </FileEditingTab>
              </div>
            ) : null
          )}
          <div
            className="sess-tab-panel sess-tab-document"
            hidden={
              active !== documentTabKey ||
              !tabs.some((tab) => tab.key === documentTabKey && tab.kind === 'document')
            }
            role={tabs.some((tab) => tab.key === documentTabKey) ? 'tabpanel' : undefined}
            id={`${id}-panel-${tabs.findIndex((tab) => tab.key === documentTabKey)}`}
            aria-labelledby={
              tabs.some((tab) => tab.key === documentTabKey)
                ? `${id}-tab-${tabs.findIndex((tab) => tab.key === documentTabKey)}`
                : undefined
            }
          >
            {typeof documentPane === 'function' ? documentPane(documentActions) : documentPane}
          </div>
        </div>
        {compareTab && onCompare ? (
          <aside
            ref={comparePane}
            className="sess-tab-compare"
            role="region"
            aria-label={`对照窗格：${compareTab.title}`}
            tabIndex={-1}
            data-resizing={compareResizing}
            style={compareResize ? { width: compareResize.width } : undefined}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeCompare();
              }
            }}
          >
            {compareResize ? (
              <SplitHandle
                aria-label="调整对照窗格宽度"
                aria-orientation="vertical"
                aria-valuemin={compareResize.min}
                aria-valuemax={compareResize.max}
                aria-valuenow={compareResize.width}
                title="拖动调整宽度；双击恢复默认宽度"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  compareDrag.current = { x: event.clientX, width: compareResize.width };
                  setCompareResizing(true);
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (compareDrag.current)
                    compareResize.onResize(
                      Math.max(
                        compareResize.min,
                        Math.min(
                          compareResize.max,
                          compareDrag.current.width - event.clientX + compareDrag.current.x
                        )
                      )
                    );
                }}
                onPointerUp={(event) => {
                  compareDrag.current = null;
                  setCompareResizing(false);
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onPointerCancel={() => {
                  compareDrag.current = null;
                  setCompareResizing(false);
                }}
                onLostPointerCapture={() => {
                  compareDrag.current = null;
                  setCompareResizing(false);
                }}
                onDoubleClick={compareResize.onReset}
                onKeyDown={(event) => {
                  const step = event.shiftKey ? 80 : 24;
                  const next =
                    event.key === 'ArrowLeft'
                      ? compareResize.width + step
                      : event.key === 'ArrowRight'
                        ? compareResize.width - step
                        : event.key === 'Home'
                          ? compareResize.min
                          : event.key === 'End'
                            ? compareResize.max
                            : undefined;
                  if (next !== undefined) {
                    event.preventDefault();
                    compareResize.onResize(
                      Math.max(compareResize.min, Math.min(compareResize.max, next))
                    );
                  }
                }}
              />
            ) : null}
            <header className="sess-tab-compare-head">
              <Columns2 size={15} aria-hidden />
              <strong title={compareTab.title}>{compareTab.title}</strong>
              {compareTab.kind === 'snapshot' ? (
                <span className="sess-compare-badge">只读快照 v{compareTab.version}</span>
              ) : (
                <span className="sess-compare-badge">对照视图</span>
              )}
              <EditorTabAction
                htmlType="button"
                aria-label="关闭对照窗格"
                title="关闭对照窗格（Esc）"
                onClick={closeCompare}
              >
                <X size={16} />
              </EditorTabAction>
            </header>
            <div className="sess-tab-panel sess-tab-compare-panel">
              <FileEditingTab tabKey={compareTab.key}>{renderTab(compareTab, null)}</FileEditingTab>
            </div>
          </aside>
        ) : null}
      </div>
    </aside>
  );
}
