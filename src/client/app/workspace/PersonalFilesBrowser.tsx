import { useAuth } from '@keeco/shared/auth';
import { UnifiedSearchInput, Select } from '@keeco/components/basic';
import { NewDocumentButton } from '@keeco/plugins/builtin/office/client/NewDocumentButton';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiQuery } from '@keeco/shared/api';
import { FILE_CATALOG_CHANGED, useFileCatalogOperation } from './fileCatalogOperations';
import { DocumentNavigationGuard } from '@keeco/plugins/builtin/office/client/DocumentNavigationGuard';
import { FilePreviewDialog } from './FilePreviewDialog';
import { useFileOpen } from '../../shared/pluginUI/fileNavigation';
import { downloadFileEntry } from '@keeco/plugins/builtin/office/client/FileDownloadButton';
import { FileEntryArtwork, readFileDirectory, type FileEntry, type FileList } from './FileEntries';
import type { PersonalFilesView } from './useWorkspaceTabs';
import {
  FileSystemExplorer,
  type FileSystemItem,
  type FileSystemOperation
} from './FileSystemExplorer';

type Item = FileSystemItem & { entry: FileEntry };
export function PersonalFilesBrowser({
  compact = false,
  onLocationChange,
  compactView,
  onCompactViewChange
}: {
  compact?: boolean;
  onLocationChange?: (href: string) => void;
  compactView?: PersonalFilesView;
  onCompactViewChange?: (view: Partial<PersonalFilesView>) => void;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const openInWorkspace = useFileOpen();
  const catalogOperation = useFileCatalogOperation();
  const [routeParams, setRouteParams] = useSearchParams();
  const [localParams, setLocalParams] = useState(new URLSearchParams());
  const params = useMemo(() => {
    if (!compact) return routeParams;
    if (!compactView) return localParams;
    const next = new URLSearchParams(localParams);
    if (compactView.folderId) next.set('folderId', compactView.folderId);
    else next.delete('folderId');
    next.set('layout', compactView.layout);
    return next;
  }, [compact, compactView, localParams, routeParams]);
  const setParams = (next: URLSearchParams) => {
    if (!compact) setRouteParams(next);
    else {
      setLocalParams(next);
      // Change only the acted-on field so rapid navigation and view changes compose.
      const change: Partial<PersonalFilesView> = {};
      if (next.get('folderId') !== params.get('folderId'))
        change.folderId = next.get('folderId') ?? '';
      if (next.get('layout') !== params.get('layout'))
        change.layout = next.get('layout') === 'list' ? 'list' : 'grid';
      if (Object.keys(change).length) onCompactViewChange?.(change);
    }
  };
  const type =
    params.get('type') === 'document'
      ? 'document'
      : params.get('type') === 'attachment'
        ? 'attachment'
        : 'all';
  const folderId = params.get('folderId') ?? '';
  const fileId = params.get('fileId') ?? '';
  const fileKind = params.get('fileKind') ?? '';
  const keyword = params.get('q') ?? '';
  const layout =
    params.get('layout') === 'grid' || (compact && params.get('layout') !== 'list')
      ? 'grid'
      : 'list';
  const [offset, setOffset] = useState(0);
  const [directory, setDirectory] = useState<FileList>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => {
      setOffset(0);
      setRevision((value) => value + 1);
    };
    window.addEventListener(FILE_CATALOG_CHANGED, changed);
    return () => window.removeEventListener(FILE_CATALOG_CHANGED, changed);
  }, []);
  const [opened, setOpened] = useState<FileEntry>();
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
  }, [folderId, type, keyword]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void readFileDirectory(folderId, offset, controller.signal, type, keyword)
      .then((data) => {
        if (!controller.signal.aborted)
          setDirectory((current) =>
            offset && current ? { ...data, data: [...current.data, ...data.data] } : data
          );
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason.message : interfaceCopy('文件列表暂时无法加载')
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, revision, type, keyword]);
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
          setError(reason instanceof Error ? reason.message : interfaceCopy('文件无法打开'));
      });
    return () => controller.abort();
  }, [fileId, fileKind, revision, openInWorkspace, compact, setRouteParams]);
  async function navigate(id: string) {
    if (!(await canLeave())) return;
    const next = new URLSearchParams(params);
    next.delete('fileId');
    next.delete('fileKind');
    if (!compact) next.set('section', 'self');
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
    await catalogOperation(
      operation.action,
      operation.item?.entry,
      folderId || null,
      operation.name
    );
  }
  const items: Item[] = (directory?.data ?? []).map((entry) => ({
    id: `${entry.kind}:${entry.id}`,
    name: entry.name,
    folder: entry.kind === 'folder',
    entry,
    icon: <FileEntryArtwork entry={entry} />,
    modified: entry.updatedAt
      ? new Date(entry.updatedAt).toLocaleString(interfaceLocale(), {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      : '—',
    source: interfaceCopy(user?.kind === 'local-owner' ? '本机' : '我的文件'),
    type:
      entry.kind === 'folder'
        ? interfaceCopy('文件夹')
        : (entry.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ??
          interfaceCopy(entry.kind === 'document' ? '文档' : '附件')),
    size:
      entry.kind === 'folder' || entry.sizeBytes === undefined
        ? '—'
        : formatFileSize(entry.sizeBytes)
  }));
  return (
    <>
      <DocumentNavigationGuard active={Boolean(opened)} canLeave={canLeave} />
      <FileSystemExplorer
        label={interfaceCopy(type === 'document' ? '文档' : '我的文件')}
        browse={!compact}
        emptyText={keyword ? interfaceCopy('没有匹配的文件') : undefined}
        toolbar={
          <>
            {!compact && (
              <UnifiedSearchInput
                type="search"
                aria-label={interfaceCopy('搜索文件')}
                placeholder={interfaceCopy('搜索文件')}
                allowClear
                value={keyword}
                onChange={(q) => {
                  const next = new URLSearchParams(params);
                  if (q) next.set('q', q);
                  else next.delete('q');
                  setOffset(0);
                  setRouteParams(next, { replace: true });
                }}
              />
            )}
            <Select
              aria-label={interfaceCopy('文件类型')}
              value={type}
              options={[
                { value: 'all', label: interfaceCopy('全部文件') },
                { value: 'document', label: interfaceCopy('文档') },
                { value: 'attachment', label: interfaceCopy('附件') }
              ]}
              onChange={(value) => {
                const next = new URLSearchParams(params);
                if (value === 'all') next.delete('type');
                else next.set('type', value);
                setDirectory(undefined);
                setOffset(0);
                setLoading(true);
                setParams(next);
              }}
            />
            {(type === 'document' ||
              (!compact && type === 'all' && !folderId && directory?.access?.manage)) && (
              <NewDocumentButton
                onOpen={async (entry) => {
                  if (!(await canLeave())) return false;
                  refresh();
                  if (openInWorkspace) return openInWorkspace(entry);
                  setOpened(entry);
                  return true;
                }}
              />
            )}
          </>
        }
        compact={compact}
        items={items}
        path={directory?.ancestors ?? []}
        onNavigate={(id) => navigate(id.startsWith('file:') ? folderId : id)}
        onOpen={open}
        onRefresh={refresh}
        onOperation={
          directory?.directoriesReady && directory.access?.manage !== false ? operate : undefined
        }
        onDownload={(item) => downloadFileEntry(item.entry)}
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
              {interfaceCopy('加载更多')}
            </ControlButton>
          )
        }
      ></FileSystemExplorer>
      {error && folderId && !directory && (
        <ControlButton htmlType="button" onClick={() => void navigate('')}>
          {interfaceCopy('返回我的文件')}
        </ControlButton>
      )}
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
