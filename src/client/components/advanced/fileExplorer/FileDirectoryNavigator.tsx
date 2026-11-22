import { useEffect, useState, type ReactNode } from 'react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { FileSystemExplorer } from './FileSystemExplorer';
import { FileNavigationRail } from './FileNavigationRail';
import { FileNavigator } from './FileNavigator';
import { MaterialPreviewLayout } from '../resourceDocument/MaterialPreviewLayout';
import { formatByteSize } from '../../../shared/domain/artifactPayload';
import type { ExplorerEntry, ExplorerDirectory, FileNavigatorProps } from './FileNavigator';
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Directory and tree views consume the same owner adapter and operation menu. */
export function FileDirectoryNavigator<T extends ExplorerEntry>({
  label,
  load,
  onOpen,
  onFolder,
  revision,
  onRefresh,
  toolbar,
  notice,
  menu,
  emptyState,
  onRename,
  onDelete,
  onClipboard,
  onCancelClipboard,
  clipboardActions,
  isCut,
  onRoot,
  onMove,
  selectedKey,
  reveal,
  preview,
  onReturn,
  expansionScope,
  directoryPath
}: FileNavigatorProps<T> & { preview?: ReactNode; onReturn?: () => void; directoryPath?: T[] }) {
  const [localPath, setParents] = useState<T[]>([]);
  const parents = directoryPath ?? localPath;
  const parent = parents.at(-1) ?? null;
  const [state, setState] = useState<{
    parent: T | null;
    data?: ExplorerDirectory<T>;
    error?: string;
  }>();
  const [refresh, setRefresh] = useState(0);
  const current = state?.parent === parent ? state : undefined;
  useEffect(() => {
    const controller = new AbortController();
    setState(undefined);
    void load(parent, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ parent, data });
      },
      (reason: unknown) => {
        if (!controller.signal.aborted)
          setState({
            parent,
            error: reason instanceof Error ? reason.message : interfaceCopy('文件读取失败')
          });
      }
    );
    return () => controller.abort();
  }, [load, parent, revision, refresh]);
  const entries = [...(current?.data?.entries ?? [])].sort(
    (a, b) => Number(b.folder) - Number(a.folder) || names.compare(a.name, b.name)
  );
  // A status column of dead dashes reads as noise; show it only when something has a badge.
  const statusUsed = entries.some((entry) => entry.badge || entry.badgeLabel);
  return (
    <div className="file-directory-workspace">
      <FileNavigationRail>
        <FileNavigator
          browseOnClick
          label={interfaceCopy('文件目录')}
          rootLabel={label}
          onRoot={() => {
            if (preview) onReturn?.();
            if (!directoryPath) setParents([]);
            onRoot?.();
          }}
          expansionScope={expansionScope}
          load={load}
          revision={(revision ?? 0) + refresh}
          onOpen={onOpen}
          onFolder={(entry) => {
            if (preview) onReturn?.();
            onFolder?.(entry);
          }}
          dismissOnFolder
          onFolderPath={directoryPath ? undefined : setParents}
          selectedKey={preview ? selectedKey : parent?.key}
          reveal={preview ? reveal : parents.slice(0, -1)}
          menu={menu}
          onRename={onRename}
          onDelete={onDelete}
          onMove={onMove}
          onClipboard={onClipboard}
          clipboardActions={clipboardActions}
          onCancelClipboard={onCancelClipboard}
          isCut={isCut}
        />
      </FileNavigationRail>
      <MaterialPreviewLayout
        replaceList
        previewKey={selectedKey}
        preview={preview}
        onReturn={onReturn}
      >
        <FileSystemExplorer
          label={label}
          items={entries.map((entry) => ({
            ...entry,
            id: entry.key,
            previewOnly: entry.readOnly,
            size:
              typeof entry.sizeBytes === 'number' && !entry.folder
                ? formatByteSize(entry.sizeBytes)
                : '',
            cells: { status: entry.badgeLabel || entry.badge || '' },
            entry
          }))}
          path={parents.map((entry) => ({ id: entry.key, name: entry.name }))}
          columns={statusUsed ? ['status', 'size'] : ['size']}
          columnLabels={{ status: interfaceCopy('状态') }}
          onNavigate={(id) => {
            const next = id
              ? parents.slice(0, parents.findIndex((entry) => entry.key === id) + 1)
              : [];
            if (!directoryPath) setParents(next);
            if (next.at(-1)) onFolder?.(next.at(-1)!);
            else onRoot?.();
          }}
          onOpen={({ entry }) => {
            if (entry.folder) {
              if (!directoryPath) setParents((value) => [...value, entry]);
              onFolder?.(entry);
            } else onOpen(entry, false);
          }}
          onPreview={({ entry }) => onOpen(entry, true)}
          itemMenu={(item) => menu?.(item?.entry ?? null, parent)}
          isCut={(item) => Boolean(isCut?.(item.entry))}
          onCommand={(command, item) => {
            if (command === 'cancel' && onCancelClipboard) {
              onCancelClipboard();
              return true;
            }
            if (command === 'rename' && item && !item.entry.readOnly && onRename) {
              onRename(item.entry);
              return true;
            }
            if (command === 'delete' && item && !item.entry.readOnly && onDelete) {
              onDelete(item.entry);
              return true;
            }
            if (
              (command === 'copy' || command === 'cut' || command === 'paste') &&
              onClipboard &&
              (clipboardActions ?? ['copy', 'cut', 'paste']).includes(command)
            ) {
              if (item?.entry.readOnly || (command !== 'paste' && !item)) return false;
              onClipboard(command, item?.entry ?? null, parent);
              return true;
            }
            return false;
          }}
          onRefresh={() => {
            setRefresh((value) => value + 1);
            onRefresh?.();
          }}
          loading={!current}
          error={current?.error}
          toolbar={
            typeof toolbar === 'function' ? toolbar(parent, parents.at(-2) ?? null) : toolbar
          }
          notice={notice}
          footer={current?.data?.notice && <span role="status">{current.data.notice}</span>}
          centerEmpty
          emptyContent={emptyState}
        />
      </MaterialPreviewLayout>
    </div>
  );
}
