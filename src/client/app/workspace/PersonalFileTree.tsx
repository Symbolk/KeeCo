import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Input, Modal, type MenuProps } from '@keeco/components/basic';
import { IconButton } from '@keeco/components/basic/Controls';
import { FolderPlus, FilePlus } from 'lucide-react';
import {
  FileNavigator,
  type ExplorerEntry
} from '@keeco/components/advanced/fileExplorer/FileNavigator';
import { readFileDirectory, type FileEntry } from './FileEntries';
import {
  useFileBrowserNavigation,
  useFileOpen,
  fileEntryKey
} from '../../shared/pluginUI/fileNavigation';
import { FILE_CATALOG_CHANGED, useFileCatalogOperation } from './fileCatalogOperations';
import { downloadFileEntry } from '@keeco/plugins/documents/client/FileDownloadButton';
import type { FileSystemAction } from './FileSystemExplorer';
import { useFileReadOnlyPresentation } from '../../shared/hooks/useFileReadOnlyPresentation';
import { EditorDraftScope } from '@keeco/plugins/documents/client/editorDraftStorage';

type Entry = ExplorerEntry & { file: FileEntry };
const treeEntry = (file: FileEntry): Entry => ({
  key: fileEntryKey(file),
  name: file.name,
  folder: file.kind === 'folder',
  file
});
export function PersonalFileTree() {
  useInterfaceLanguage();
  const readOnly = useFileReadOnlyPresentation();
  const scope = useContext(EditorDraftScope);
  const [params, setParams] = useSearchParams();
  const folderId = params.get('folderId') ?? '';
  const open = useFileOpen();
  const navigation = useFileBrowserNavigation();
  const operation = useFileCatalogOperation();
  const [revision, setRevision] = useState(0);
  const [reveal, setReveal] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);
  const canEdit = ready && !readOnly;
  const [dialog, setDialog] = useState<{
    action: FileSystemAction;
    entry?: Entry;
    parentId: string | null;
  }>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clipboard, setClipboard] = useState<{ entry: Entry; cut: boolean }>();
  const working = useRef(false);
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener(FILE_CATALOG_CHANGED, refresh);
    return () => window.removeEventListener(FILE_CATALOG_CHANGED, refresh);
  }, []);
  const load = useCallback(async (parent: Entry | null, signal: AbortSignal) => {
    const entries: Entry[] = [];
    for (let offset = 0; ; offset += 100) {
      const result = await readFileDirectory(parent?.file.id ?? '', offset, signal);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (!parent) setReady(result.directoriesReady && result.access?.manage !== false);
      entries.push(...result.data.map(treeEntry));
      if (!result.hasMore) break;
      if (!result.data.length || offset >= 100000)
        throw new Error(interfaceCopy('目录过大，无法完整读取'));
    }
    return { entries };
  }, []);
  const currentParent = navigation?.activeFile?.parentId ?? folderId;
  useEffect(() => {
    const controller = new AbortController();
    void readFileDirectory(currentParent, 0, controller.signal)
      .then((directory) => {
        if (!controller.signal.aborted)
          setReveal(
            directory.ancestors.map((folder) =>
              treeEntry({
                ...folder,
                kind: 'folder',
                mediaType: '',
                sizeBytes: 0,
                version: null,
                updatedAt: ''
              })
            )
          );
      })
      .catch(() => {
        /* The tree's directory loader exposes unavailable folders. */
      });
    return () => controller.abort();
  }, [currentParent, revision]);
  function ask(
    action: FileSystemAction,
    entry?: Entry,
    parentId: string | null = folderId || null
  ) {
    if (!canEdit) return;
    setError('');
    setName(
      action === 'rename'
        ? entry!.name
        : action === 'create-file'
          ? interfaceCopy('新建文本文件.txt')
          : interfaceCopy('新建文件夹')
    );
    setDialog({ action, entry, parentId });
  }
  async function run(
    action: FileSystemAction,
    entry?: Entry,
    parentId?: string | null,
    value?: string
  ) {
    if (!canEdit || working.current) return false;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      return await operation(action, entry?.file, parentId, value);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : interfaceCopy('文件操作失败'));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function menu(entry: Entry | null, parent: Entry | null): MenuProps['items'] {
    const destination = entry?.folder ? entry.file.id : (parent?.file.id ?? null);
    return [
      ...(entry && !entry.folder
        ? [
            {
              key: 'open',
              label: interfaceCopy('打开'),
              onClick: () => {
                void open?.(entry.file);
              }
            }
          ]
        : []),
      ...(canEdit
        ? [
            {
              key: 'new-folder',
              label: interfaceCopy('新建文件夹'),
              onClick: () => ask('create-folder', undefined, destination)
            },
            {
              key: 'new-file',
              label: interfaceCopy('新建文本文件'),
              onClick: () => ask('create-file', undefined, destination)
            },
            { type: 'divider' as const },
            ...(entry
              ? [
                  {
                    key: 'rename',
                    label: interfaceCopy('重命名'),
                    extra: 'F2',
                    onClick: () => ask('rename', entry)
                  },
                  {
                    key: 'cut',
                    label: interfaceCopy('剪切'),
                    onClick: () => setClipboard({ entry, cut: true })
                  },
                  {
                    key: 'copy',
                    label: interfaceCopy('复制'),
                    onClick: () => setClipboard({ entry, cut: false })
                  }
                ]
              : []),
            {
              key: 'paste',
              label: interfaceCopy('粘贴'),
              disabled: !clipboard,
              onClick: async () => {
                if (
                  clipboard &&
                  (await run(clipboard.cut ? 'move' : 'copy', clipboard.entry, destination))
                ) {
                  if (clipboard.cut) setClipboard(undefined);
                }
              }
            },
            ...(entry
              ? [
                  {
                    key: 'delete',
                    label: interfaceCopy('删除'),
                    danger: true,
                    onClick: () => ask('delete', entry)
                  }
                ]
              : [])
          ]
        : []),
      ...(entry && !entry.folder
        ? [
            {
              key: 'download',
              label: interfaceCopy('下载'),
              onClick: () => {
                void downloadFileEntry(entry.file).catch((reason) => setError(String(reason)));
              }
            }
          ]
        : [])
    ];
  }
  const selectedKey = useMemo(
    () =>
      navigation?.activeFile
        ? fileEntryKey(navigation.activeFile)
        : folderId
          ? `folder:${folderId}`
          : undefined,
    [navigation?.activeFile, folderId]
  );
  return (
    <>
      <FileNavigator
        label={interfaceCopy('会话产物')}
        expansionScope={scope ? JSON.stringify([scope, 'files']) : undefined}
        load={load}
        revision={revision}
        selectedKey={selectedKey}
        reveal={reveal}
        onOpen={(entry) => {
          void open?.(entry.file);
        }}
        onFolder={(entry) => {
          navigation?.showDirectory();
          const next = new URLSearchParams(params);
          next.delete('section');
          next.delete('fileId');
          next.delete('fileKind');
          next.set('folderId', entry.file.id);
          setParams(next);
        }}
        menu={menu}
        onRename={canEdit ? (entry) => ask('rename', entry) : undefined}
        onDelete={canEdit ? (entry) => ask('delete', entry) : undefined}
        onClipboard={
          canEdit
            ? (action, entry, parent) => {
                if ((action === 'copy' || action === 'cut') && entry)
                  setClipboard({ entry, cut: action === 'cut' });
                if (action === 'paste' && clipboard) {
                  const pending = clipboard;
                  void run(
                    pending.cut ? 'move' : 'copy',
                    pending.entry,
                    entry?.folder ? entry.file.id : (parent?.file.id ?? null)
                  ).then((success) => {
                    if (success && pending.cut)
                      setClipboard((current) => (current === pending ? undefined : current));
                  });
                }
              }
            : undefined
        }
        onMove={
          canEdit
            ? async (entry, parent) => {
                await run('move', entry, parent?.file.id ?? null);
              }
            : undefined
        }
        toolbar={
          canEdit && (
            <>
              <IconButton
                label={interfaceCopy('新建文本文件')}
                icon={<FilePlus size={15} />}
                onClick={() => ask('create-file')}
              />
              <IconButton
                label={interfaceCopy('新建文件夹')}
                icon={<FolderPlus size={15} />}
                onClick={() => ask('create-folder')}
              />
            </>
          )
        }
      />
      {error && !dialog && (
        <StatusNotice as="p" tone="error" role="alert" className="file-navigator-error">
          {error}
        </StatusNotice>
      )}
      <Modal
        open={canEdit && Boolean(dialog)}
        overlaySize="compact"
        title={
          dialog?.action === 'delete'
            ? interfaceCopy('删除“{{v0}}”？', { v0: dialog.entry?.name })
            : dialog?.action === 'rename'
              ? interfaceCopy('重命名')
              : dialog?.action === 'create-file'
                ? interfaceCopy('新建文本文件')
                : interfaceCopy('新建文件夹')
        }
        okText={dialog?.action === 'delete' ? interfaceCopy('删除') : interfaceCopy('确定')}
        cancelText={interfaceCopy('取消')}
        confirmLoading={busy}
        okButtonProps={{
          danger: dialog?.action === 'delete',
          disabled: busy || (dialog?.action !== 'delete' && (!name.trim() || /[/\\]/.test(name)))
        }}
        onCancel={() => {
          if (!busy) setDialog(undefined);
        }}
        onOk={async () => {
          if (dialog && (await run(dialog.action, dialog.entry, dialog.parentId, name.trim())))
            setDialog(undefined);
        }}
      >
        {dialog?.action === 'delete' ? (
          <p>{interfaceCopy('该项目及文件夹中的内容将被删除。')}</p>
        ) : (
          <Input
            aria-label={interfaceCopy('文件名称')}
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
          />
        )}
        {error && (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
      </Modal>
    </>
  );
}
