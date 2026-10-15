import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, FileUp, Presentation, Table2 } from 'lucide-react';
import {
  OfficeCreateFileDialog,
  OfficeImportFileDialog,
  officeNewFileTypes,
  type OfficeNewFileType
} from './OfficeFileActions';
import './OfficeStartTab.css';
import { useSearchParams } from 'react-router-dom';
import { apiQuery, apiRequest } from '@keeco/shared/api';
import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { FilePreviewDialog } from './FilePreviewDialog';
import { useFileOpen } from './FileOpenContext';
import { downloadFileEntries, downloadFileEntry } from './FileDownloadButton';
import {
  FileEntryArtwork,
  readFileDirectory,
  readRecentFiles,
  type FileEntry,
  type FileList,
  type RecentFileEntry
} from './FileEntries';
import {
  FileSystemExplorer,
  type FileSystemItem,
  type FileSystemOperation
} from './FileSystemExplorer';

type Item = FileSystemItem & { entry: FileEntry };
export function PersonalFilesBrowser({
  compact = false,
  start = false,
  onLocationChange
}: {
  compact?: boolean;
  start?: boolean;
  onLocationChange?: (href: string) => void;
}) {
  const openInWorkspace = useFileOpen();
  const [routeParams, setRouteParams] = useSearchParams();
  const [localParams, setLocalParams] = useState(new URLSearchParams());
  const params = compact ? localParams : routeParams;
  const setParams = (next: URLSearchParams) =>
    compact ? setLocalParams(next) : setRouteParams(next);
  const folderId = params.get('folderId') ?? '';
  const fileId = params.get('fileId') ?? '';
  const fileKind = params.get('fileKind') ?? '';
  const layout = params.get('layout') === 'list' ? 'list' : 'grid';
  const [offset, setOffset] = useState(0);
  const [directory, setDirectory] = useState<FileList>();
  const [recent, setRecent] = useState<RecentFileEntry[]>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [opened, setOpened] = useState<FileEntry>();
  const [creation, setCreation] = useState<OfficeNewFileType>();
  const [importFile, setImportFile] = useState<File>();
  const fileInput = useRef<HTMLInputElement>(null);
  const guard = useRef<(() => boolean | Promise<boolean>) | undefined>(undefined);
  const registerCloseGuard = useCallback(
    (value: (() => boolean | Promise<boolean>) | undefined) => {
      guard.current = value;
    },
    []
  );
  const canLeave = useCallback(() => guard.current?.() ?? true, []);
  useEffect(() => {
    onLocationChange?.(`/files?${params}`);
  }, [params, onLocationChange]);
  useEffect(() => {
    setOffset(0);
    setDirectory(undefined);
    setLoading(true);
  }, [folderId]);
  // The start tab lists the account's most recent files; failures stay silent
  // because the directory below still reports its own loading problems.
  useEffect(() => {
    if (!start) return;
    const controller = new AbortController();
    setRecent(undefined);
    readRecentFiles(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setRecent(data.data);
      },
      () => {}
    );
    return () => controller.abort();
  }, [start, revision]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void readFileDirectory(folderId, offset, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setDirectory((current) =>
            offset && current ? { ...data, data: [...current.data, ...data.data] } : data
          );
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '文件列表暂时无法加载');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, revision]);
  useEffect(() => {
    setOpened(undefined);
    if (!fileId || (fileKind !== 'attachment' && fileKind !== 'document')) return;
    const controller = new AbortController();
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: { kind: fileKind, id: fileId },
      signal: controller.signal
    })
      .then((value) => {
        if (!controller.signal.aborted) {
          if (openInWorkspace) {
            openInWorkspace(value);
            const consumeLink = (current: URLSearchParams) => {
              const next = new URLSearchParams(current);
              next.delete('fileId');
              next.delete('fileKind');
              return next;
            };
            if (compact) setLocalParams(consumeLink);
            else setRouteParams(consumeLink, { replace: true });
          } else setOpened(value);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '文件无法打开');
      });
    return () => controller.abort();
  }, [fileId, fileKind, revision, openInWorkspace, compact, setRouteParams]);
  async function navigate(id: string) {
    if (!(await canLeave())) return;
    const next = new URLSearchParams(params);
    next.delete('fileId');
    next.delete('fileKind');
    if (id) next.set('folderId', id);
    else next.delete('folderId');
    setParams(next);
    if (id !== folderId) {
      setDirectory(undefined);
      setOffset(0);
      setLoading(true);
    }
  }
  async function open(item: Item) {
    if (item.entry.kind === 'folder') {
      navigate(item.entry.id);
      return;
    }
    if (!(await canLeave())) return;
    if (openInWorkspace) {
      openInWorkspace(item.entry);
      return;
    }
    const next = new URLSearchParams(params);
    next.set('fileId', item.entry.id);
    next.set('fileKind', item.entry.kind);
    setParams(next);
  }
  function refresh() {
    setOffset(0);
    setRevision((value) => value + 1);
  }
  async function operate(operation: FileSystemOperation<Item>) {
    const result = await apiRequest<{ id: string; kind?: FileEntry['kind'] }>(
      '/api/v1/files/operations',
      {
        body: {
          action: operation.action,
          name: operation.name,
          parentId: folderId || null,
          ...(operation.item
            ? { source: { kind: operation.item.entry.kind, id: operation.item.entry.id } }
            : {})
        }
      }
    );
    if (operation.action === 'create-file' && result.kind === 'document') {
      try {
        const entry = await apiQuery<FileEntry>('/api/v1/files/entry', {
          query: { kind: result.kind, id: result.id }
        });
        await open({ id: `document:${entry.id}`, name: entry.name, entry });
      } catch {
        // Creation succeeded. Keep it discoverable; do not encourage a duplicate write.
        setError('文件已创建，暂时无法打开。请刷新列表后打开。');
      }
    }
  }
  const items: Item[] = (directory?.data ?? []).map((entry) => ({
    id: `${entry.kind}:${entry.id}`,
    name: entry.name,
    folder: entry.kind === 'folder',
    entry,
    icon: <FileEntryArtwork entry={entry} />,
    modified: new Date(entry.updatedAt).toLocaleDateString(),
    type: entry.kind === 'document' ? '文档' : '附件',
    size: formatFileSize(entry.sizeBytes)
  }));
  return (
    <>
      <DocumentNavigationGuard active={Boolean(opened)} canLeave={canLeave} />
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".docx,.xlsx,.pptx,.pdf,.md,.txt"
        aria-label="选择本地文档"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) setImportFile(file);
        }}
      />
      {start && (
        <section className="office-start-header" aria-label="新建与打开文档">
          <h2>开始一份文档</h2>
          <p>新建空白文件或打开本地文档，直接开始编辑。</p>
          <div className="office-start-formats">
            {officeNewFileTypes.map((type) => {
              const Icon =
                type.extension === 'xlsx'
                  ? Table2
                  : type.extension === 'pptx'
                    ? Presentation
                    : FileText;
              return (
                <ControlButton
                  key={type.extension}
                  htmlType="button"
                  disabled={!directory?.directoriesReady}
                  onClick={() => setCreation(type.extension)}
                >
                  <Icon size={22} aria-hidden />
                  <span>{type.label}</span>
                  <small>.{type.extension}</small>
                </ControlButton>
              );
            })}
          </div>
          {recent?.length ? (
            <div className="office-start-recent" aria-label="最近文件">
              <h3>最近文件</h3>
              <ul>
                {recent.map((entry) => (
                  <li key={`${entry.kind}:${entry.id}`}>
                    <ControlButton
                      htmlType="button"
                      aria-label={`打开 ${entry.name}`}
                      onClick={() =>
                        open({ id: `${entry.kind}:${entry.id}`, name: entry.name, entry })
                      }
                    >
                      <FileEntryArtwork entry={entry} />
                      <span className="office-recent-name">{entry.name}</span>
                      <small>
                        {entry.folderName ?? '我的文件'} · {formatRecentTime(entry.updatedAt)}
                      </small>
                    </ControlButton>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      )}
      <FileSystemExplorer
        label="我的文件"
        compact={compact}
        toolsLayout={start ? 'inline' : undefined}
        items={items}
        path={directory?.ancestors ?? []}
        onNavigate={(id) => navigate(id.startsWith('file:') ? folderId : id)}
        onOpen={open}
        onRefresh={refresh}
        onOperation={directory?.directoriesReady ? operate : undefined}
        onCreateFile={() => setCreation('docx')}
        toolbar={
          <ControlButton
            htmlType="button"
            disabled={!directory?.directoriesReady}
            onClick={() => fileInput.current?.click()}
          >
            <FileUp size={17} aria-hidden />
            打开本地文件
          </ControlButton>
        }
        onDownload={(item) => downloadFileEntry(item.entry)}
        onDownloadBatch={async (selection) => {
          const files = selection
            .map((item) => item.entry)
            .filter((entry) => entry.kind !== 'folder');
          if (!files.length) return;
          if (files.length === 1) {
            await downloadFileEntry(files[0]!);
            return;
          }
          try {
            const report = await downloadFileEntries(files);
            if (report.failed.length) {
              const total = report.exported + report.attachments + report.failed.length;
              setError(
                `批量下载完成：${total - report.failed.length}/${total} 个文件成功。` +
                  report.failed.map((file) => `${file.name}：${file.message}`).join('；')
              );
            } else setError('');
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : '批量下载失败，请重试');
          }
        }}
        layout={layout}
        onLayoutChange={(value) => {
          const next = new URLSearchParams(params);
          next.set('layout', value);
          setParams(next);
        }}
        loading={loading}
        error={error}
        footer={
          directory?.hasMore && (
            <ControlButton
              htmlType="button"
              disabled={loading}
              onClick={() => setOffset((value) => value + 100)}
            >
              加载更多
            </ControlButton>
          )
        }
      ></FileSystemExplorer>
      <OfficeCreateFileDialog
        type={creation}
        parentId={folderId || null}
        onCreated={(entry) => open({ id: `document:${entry.id}`, name: entry.name, entry })}
        onClose={() => {
          setCreation(undefined);
          refresh();
        }}
      />
      <OfficeImportFileDialog
        file={importFile}
        parentId={folderId || null}
        onCreated={(entry) => open({ id: `document:${entry.id}`, name: entry.name, entry })}
        onClose={() => {
          setImportFile(undefined);
          refresh();
        }}
      />
      {opened && (
        <FilePreviewDialog
          key={`${opened.kind}:${opened.id}`}
          entry={opened}
          onClose={() => navigate(folderId)}
          registerCloseGuard={registerCloseGuard}
        />
      )}
    </>
  );
}
function formatFileSize(bytes: number) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function formatRecentTime(iso: string) {
  const value = new Date(iso);
  const now = new Date();
  const sameDay =
    value.getFullYear() === now.getFullYear() &&
    value.getMonth() === now.getMonth() &&
    value.getDate() === now.getDate();
  if (sameDay)
    return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
  if (value.getFullYear() === now.getFullYear())
    return `${value.getMonth() + 1}月${value.getDate()}日`;
  return `${value.getFullYear()}/${value.getMonth() + 1}/${value.getDate()}`;
}
