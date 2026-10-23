import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAuth } from '@keeco/shared/auth';
import { EditorTabMenu } from '@keeco/components/advanced';
import { approvedTabCloses } from './workspaceTabActions';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useCallback, useEffect, type ReactNode } from 'react';
import { FileBrowserNavigation, FileOpenProvider, fileEntryKey } from './FileOpenContext';
import { apiQuery } from '@keeco/shared/api';
import { FileNavigationRail } from '@keeco/components/advanced/fileExplorer/FileNavigationRail';
import type { FileEntry } from './FileEntries';
import { WorkspaceTabs } from './WorkspaceTabs';
import { FilePreviewTab } from './FilePreviewTab';
import { useWorkspaceTabs } from './useWorkspaceTabs';
import { useWorkspaceGuards } from './useWorkspaceGuards';
import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { FileEditingProvider } from '../../shared/agent/FileEditingState';
import {
  DesktopWindowContext,
  useDesktopWindow
} from '@keeco/components/advanced/DesktopWindowContext';
import './WorkspaceFiles.css';

/** The Files application and conversation share the same tab host and file surfaces. */
export function FilesWorkbench({
  children,
  navigation
}: {
  children: ReactNode;
  navigation?: ReactNode;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const tabs = useWorkspaceTabs(`${user?.tenantId}:${user?.id}:files`, Boolean(user));
  const { open, closeMany } = tabs;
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
    const approved = await approvedTabCloses(
      keys,
      (key) => tabs.isCurrent() && guards.canClose(key)
    );
    if (!tabs.isCurrent()) return false;
    closeMany(approved);
    return approved.length === keys.length;
  };
  const closeFile = (key: string) => closeFiles([key]);
  const reopen = () => {
    if (tabs.lastClosed) tabs.restoreClosed(tabs.lastClosed);
  };
  const activeTab = tabs.tabs.find((tab) => tab.key === tabs.active);
  const activeEntry = activeTab?.kind === 'file' ? activeTab.entry : undefined;
  const { updateFileEntry, isCurrent } = tabs;
  useEffect(() => {
    if (!activeEntry || activeEntry.kind === 'folder') return;
    const controller = new AbortController();
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: { kind: activeEntry.kind, id: activeEntry.id },
      signal: controller.signal
    })
      .then((entry) => {
        if (!controller.signal.aborted && isCurrent()) updateFileEntry(entry);
      })
      .catch(() => {
        /* File surface retains its own load/retry state. */
      });
    return () => controller.abort();
  }, [activeEntry?.id, activeEntry?.kind, updateFileEntry, isCurrent]);
  return (
    <FileEditingProvider draftScope={user ? `${user.tenantId}:${user.id}:files` : undefined}>
      <FileOpenProvider openFile={openFile}>
        <FileBrowserNavigation.Provider
          value={{
            showDirectory: tabs.hide,
            activeFile: activeTab?.kind === 'file' ? activeTab.entry : undefined,
            beforeMutation: async (entry) =>
              entry?.kind === 'folder'
                ? guards.canLeave()
                : entry
                  ? guards.canClose(fileEntryKey(entry))
                  : true,
            afterMutation: async () => {
              await Promise.all(
                tabs.tabs.map(async (tab) => {
                  if (tab.kind !== 'file' || tab.entry.kind === 'folder') return;
                  try {
                    const entry = await apiQuery<FileEntry>('/api/v1/files/entry', {
                      query: { kind: tab.entry.kind, id: tab.entry.id }
                    });
                    if (tabs.isCurrent()) tabs.updateFileEntry(entry);
                  } catch (reason) {
                    // Only an authoritative disappearance closes a tab; network errors retain it.
                    if (
                      tabs.isCurrent() &&
                      reason &&
                      typeof reason === 'object' &&
                      'status' in reason &&
                      reason.status === 404
                    )
                      tabs.closeMany([tab.key]);
                  }
                })
              );
            }
          }}
        >
          <DocumentNavigationGuard active={tabs.tabs.length > 0} canLeave={guards.canLeave} />
          <div
            className={`files-workbench${navigation ? ' files-workbench-with-navigation' : ''}`}
            onKeyDown={(event) => {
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
            {navigation && (
              <FileNavigationRail key={`navigation:${user?.tenantId}:${user?.id}`}>
                {navigation}
              </FileNavigationRail>
            )}
            <div className="files-workbench-content" key={`content:${user?.tenantId}:${user?.id}`}>
              <EditorTabMenu
                trigger={['contextMenu']}
                menu={{
                  items: tabs.lastClosed
                    ? [
                        {
                          key: 'reopen',
                          label: interfaceCopy('重新打开已关闭的标签页'),
                          onClick: reopen
                        }
                      ]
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
                onReorder={tabs.reorder}
                onReopen={tabs.lastClosed ? reopen : undefined}
                onClose={closeFile}
                onCloseMany={closeFiles}
                onOpen={tabs.hide}
                onHide={tabs.hide}
                hideLabel={interfaceCopy('返回文件列表')}
                documentPane={null}
                renderTab={(tab, actionsContainer) =>
                  tab.kind === 'file' ? (
                    <FilePreviewTab
                      entry={tab.entry}
                      actionsContainer={actionsContainer}
                      registerGuard={guards.register}
                      onClose={() => closeFile(tab.key)}
                    />
                  ) : null
                }
              />
              {!tabs.active && tabs.tabs.length > 0 && (
                <ControlButton
                  className="files-return-editor"
                  htmlType="button"
                  onClick={() => tabs.select(tabs.tabs.at(-1)!.key)}
                >
                  {interfaceCopy('返回已打开的文件')}
                </ControlButton>
              )}
            </div>
          </div>
        </FileBrowserNavigation.Provider>
      </FileOpenProvider>
    </FileEditingProvider>
  );
}
