import { useAuth } from '@keeco/shared/auth';
import { EditorTabMenu } from '@keeco/components/advanced';
import { approvedTabCloses } from './workspaceTabActions';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FileOpenProvider, fileEntryKey } from './FileOpenContext';
import type { FileEntry } from './FileEntries';
import { WorkspaceTabs } from './WorkspaceTabs';
import { FilePreviewTab } from './FilePreviewTab';
import { snapshotTabKey, useWorkspaceTabs, type SnapshotTab } from './useWorkspaceTabs';
import { useWorkspaceGuards } from './useWorkspaceGuards';
import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { FileEditingProvider } from '../../shared/agent/FileEditingState';
import { OfficeSnapshotPane } from '../../shared/agent/OfficeSnapshotPane';
import {
  WorkspaceCompareProvider,
  type WorkspaceCompareActions,
  type WorkspaceSnapshotTarget
} from '../../shared/agent/WorkspaceCompareContext';
import type { OfficePreviewResize } from '../../shared/agent/OfficePreview';
import {
  DesktopWindowContext,
  useDesktopWindow
} from '@keeco/components/advanced/DesktopWindowContext';
import './WorkspaceFiles.css';
import { OfficeStartTab } from './OfficeStartTab';

/** The Files application and conversation share the same tab host and file surfaces. */
export function FilesWorkbench({
  children,
  initialStart = false,
  layoutScope = 'files'
}: {
  children: ReactNode;
  initialStart?: boolean;
  layoutScope?: 'files' | 'office';
}) {
  const { user } = useAuth();
  const tabs = useWorkspaceTabs(`${user?.tenantId}:${user?.id}:${layoutScope}`, Boolean(user));
  const initialized = useRef('');
  useEffect(() => {
    if (!initialStart || !user || initialized.current === `${user.tenantId}:${user.id}`) return;
    initialized.current = `${user.tenantId}:${user.id}`;
    if (!tabs.tabs.length) tabs.newTab();
  }, [initialStart, user, tabs.tabs.length, tabs.newTab]);
  const { open, openBackground, closeMany } = tabs;
  const guards = useWorkspaceGuards();
  const desktop = useDesktopWindow();
  const openFile = useCallback(
    (entry: FileEntry) => {
      if (entry.kind === 'folder') return false;
      open({ key: fileEntryKey(entry), kind: 'file', title: entry.name, entry });
      return true;
    },
    [open]
  );
  const closeFiles = async (keys: string[]) => {
    const approved = await approvedTabCloses(keys, guards.canClose);
    closeMany(approved);
    return approved.length === keys.length;
  };
  const closeFile = (key: string) => closeFiles([key]);
  const reopen = () => {
    if (tabs.lastClosed) tabs.restoreClosed(tabs.lastClosed);
  };
  // The compare pane hosts read-only snapshots or another open tab beside the
  // primary editor; opening one never activates or saves anything.
  const openCompare = tabs.openCompare;
  const compareActions = {
    openSnapshot: useCallback(
      (target: WorkspaceSnapshotTarget) => {
        const key = snapshotTabKey(target.documentId, target.version);
        const tab: SnapshotTab = {
          key,
          kind: 'snapshot',
          title: `${target.name} v${target.version}`,
          documentId: target.documentId,
          version: target.version,
          digest: target.digest,
          name: target.name,
          format: target.format
        };
        openBackground(tab);
        openCompare(key);
      },
      [openBackground, openCompare]
    ),
    openTab: openCompare
  } satisfies WorkspaceCompareActions;
  const [compareWidth, setCompareWidth] = useState(520);
  const compareResize: OfficePreviewResize | undefined = tabs.compare
    ? {
        width: compareWidth,
        min: 300,
        max: 960,
        onResize: setCompareWidth,
        onReset: () => setCompareWidth(520)
      }
    : undefined;
  const setComparePane = useCallback(
    (key: string | null) => (key ? openCompare(key) : tabs.closeCompare()),
    [openCompare, tabs.closeCompare]
  );
  return (
    <FileEditingProvider draftScope={user ? `${user.tenantId}:${user.id}:files` : undefined}>
      <FileOpenProvider openFile={openFile}>
        <WorkspaceCompareProvider actions={compareActions}>
          <DocumentNavigationGuard active={tabs.tabs.length > 0} canLeave={guards.canLeave} />
          <div
            className="files-workbench"
            onKeyDown={(event) => {
              tabs.onKeyDown(event);
              if (
                (event.ctrlKey || event.metaKey) &&
                event.shiftKey &&
                event.key.toLowerCase() === 't' &&
                tabs.lastClosed
              ) {
                event.preventDefault();
                reopen();
              }
            }}
          >
            <EditorTabMenu
              trigger={['contextMenu']}
              menu={{
                items: tabs.lastClosed
                  ? [{ key: 'reopen', label: '重新打开已关闭的标签页', onClick: reopen }]
                  : []
              }}
            >
              <div className="files-workbench-browser" hidden={Boolean(tabs.active)}>
                <DesktopWindowContext.Provider
                  value={desktop && tabs.active ? { ...desktop, titlebarElement: null } : desktop}
                >
                  {children}
                </DesktopWindowContext.Provider>
              </div>
            </EditorTabMenu>
            <WorkspaceTabs
              {...tabs}
              onSelect={tabs.select}
              onNew={tabs.newTab}
              onReorder={tabs.reorder}
              onReopen={tabs.lastClosed ? reopen : undefined}
              onClose={closeFile}
              onCloseMany={closeFiles}
              onOpen={tabs.hide}
              onHide={tabs.hide}
              hideLabel="返回文件列表"
              documentPane={null}
              compareResize={compareResize}
              onCompare={setComparePane}
              renderTab={(tab, actionsContainer) =>
                tab.kind === 'file' ? (
                  <FilePreviewTab
                    entry={tab.entry}
                    actionsContainer={actionsContainer}
                    registerGuard={guards.register}
                    onClose={() => closeFile(tab.key)}
                  />
                ) : tab.kind === 'snapshot' ? (
                  <OfficeSnapshotPane
                    documentId={tab.documentId}
                    version={tab.version}
                    digest={tab.digest}
                    name={tab.name}
                    format={tab.format}
                  />
                ) : tab.kind === 'start' ? (
                  <OfficeStartTab />
                ) : null
              }
            />
            {!tabs.active && tabs.tabs.length > 0 && (
              <ControlButton
                className="files-return-editor"
                htmlType="button"
                onClick={() => tabs.select(tabs.tabs.at(-1)!.key)}
              >
                返回已打开的文件
              </ControlButton>
            )}
          </div>
        </WorkspaceCompareProvider>
      </FileOpenProvider>
    </FileEditingProvider>
  );
}
