import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import type { DesktopLocalEntry, DesktopLocalFilePage } from '@keeco/contracts';
import {
  Button,
  ContentState,
  IconButton,
  Modal,
  Input,
  PrimaryActionButton,
  Select
} from '@keeco/components/basic';
import { ListToolbar, PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { formatByteSize } from '../../shared/domain/artifactPayload';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useCompactViewport } from '@keeco/shared/hooks/useCompactViewport';
import { FileNavigationRail } from '@keeco/components/advanced/fileExplorer/FileNavigationRail';
import {
  FileNavigator,
  type ExplorerEntry
} from '@keeco/components/advanced/fileExplorer/FileNavigator';
import { FolderOpen, FolderPlus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileSystemExplorer } from './FileSystemExplorer';
import { FileVisualPreview } from '@keeco/components/advanced/resourceDocument/FileVisualPreview';
import { MaterialPreviewLayout } from '@keeco/components/advanced/resourceDocument/MaterialPreviewLayout';
import { MaterialDetailHeader } from './MaterialsCatalog';
import { folderShortcutLabel, useLocalFolders } from './LocalFolders';

function failure(reason: unknown) {
  const message = reason instanceof Error ? reason.message : '';
  return interfaceCopy(
    message.includes('local_name_exists')
      ? '同名项目已存在，请换一个名称。'
      : message.includes('local_file_too_large')
        ? '文件超过当前预览大小限制，无法渲染。'
        : message.includes('local_file_changed')
          ? '文件在读取期间发生变化，请重新打开。'
          : message.includes('local_path_link')
            ? '请用「打开文件夹」选择链接指向的位置。'
            : message.includes('local_open_failed')
              ? '未能打开文件，请检查默认应用后重试。'
              : '无法访问，请检查文件是否仍在原处及系统访问权限，然后刷新或重新选择文件夹。'
  );
}

interface LocalTreeEntry extends ExplorerEntry {
  parts: string[];
  kind: DesktopLocalEntry['kind'];
}
function treeEntry(parts: string[], entry: DesktopLocalEntry): LocalTreeEntry {
  const path = [...parts, entry.name];
  return {
    ...entry,
    key: JSON.stringify(path),
    parts: path,
    pathLabel: path.join(' / '),
    folder: entry.kind === 'directory'
  };
}
export function LocalFilesBrowser() {
  const workspace = useLocalFolders()!;
  const { selected: folder, host, shortcuts } = workspace;
  const token = folder?.token;
  const parts = folder?.parts;
  const compact = useCompactViewport();
  const [directory, setDirectory] = useState<{
    token: string;
    parts: string[];
    entries: DesktopLocalEntry[];
    next?: DesktopLocalFilePage['next'];
    error?: string;
  }>();
  const [revision, setRevision] = useState(0);
  const [limit, setLimit] = useState(200);
  const [message, setMessage] = useState<{
    token?: string | undefined;
    text: string;
    error?: boolean;
  }>();
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<{
    token: string;
    parts: string[];
    origin: string[];
    name: string;
    open: boolean;
  }>();
  const selectedFile = preview?.token === token && preview?.origin === parts ? preview : undefined;
  const visiblePreview = selectedFile?.open ? selectedFile : undefined;
  const closePreview = () => setPreview((current) => current && { ...current, open: false });
  const readPreview = useCallback(
    async (signal: AbortSignal) => {
      if (!host?.read || !visiblePreview) throw new Error(interfaceCopy('文件暂时无法读取'));
      signal.throwIfAborted();
      try {
        const data = await host.read(visiblePreview.token, [
          ...visiblePreview.parts,
          visiblePreview.name
        ]);
        signal.throwIfAborted();
        return new Blob([new Uint8Array(data.bytes)]);
      } catch (reason) {
        signal.throwIfAborted();
        throw new Error(failure(reason), { cause: reason });
      }
    },
    [host, visiblePreview]
  );
  const [creating, setCreating] = useState<{ token: string; parts: string[]; origin: string[] }>();
  const [folderName, setFolderName] = useState('');
  // The list and tree share the host's directory snapshots, including native page cursors.
  const pages = useMemo(
    () => new Map<string, Promise<DesktopLocalFilePage>>(),
    [host, token, revision]
  );
  const readPage = useCallback(
    (location: string[], cursor?: DesktopLocalFilePage['next']) => {
      const key = JSON.stringify([location, cursor ?? null]);
      const previous = pages.get(key);
      if (previous) return previous;
      const request = (async (): Promise<DesktopLocalFilePage> => {
        if (!host || !token) return { entries: [], next: null };
        if (host.listPage)
          return host.listPage(token, location, ...(cursor ? ([cursor] as const) : []));
        const entries = await host.list(token, location);
        const names = new Intl.Collator(undefined, { numeric: true });
        return {
          entries: [...entries].sort(
            (a, b) =>
              Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
              names.compare(a.name, b.name)
          ),
          next: null
        };
      })().catch((error) => {
        pages.delete(key);
        throw error;
      });
      pages.set(key, request);
      return request;
    },
    [host, token, pages]
  );
  const loadTree = useCallback(
    async (parent: LocalTreeEntry | null, signal: AbortSignal) => {
      const location = parent?.parts ?? [];
      const entries: LocalTreeEntry[] = [];
      let cursor: DesktopLocalFilePage['next'] = null;
      do {
        signal.throwIfAborted();
        const page = await readPage(location, cursor);
        signal.throwIfAborted();
        for (const entry of page.entries)
          if (entry.kind !== 'link') entries.push(treeEntry(location, entry));
        if (page.next && cursor && page.next.offset <= cursor.offset)
          throw new Error(interfaceCopy('目录读取失败'));
        cursor = page.next;
      } while (cursor);
      return { entries };
    },
    [readPage]
  );
  const acting = useRef(false);
  const listing = directory?.token === token && directory?.parts === parts ? directory : undefined;
  const busy = pending || workspace.choosing;

  useEffect(() => {
    if (!host || !token || !parts) return;
    let active = true;
    setDirectory(undefined);
    setLimit(200);
    setMessage(undefined);
    void readPage(parts)
      .then((page) => {
        if (active) setDirectory({ token, parts, ...page });
      })
      .catch((reason) => {
        if (active) setDirectory({ token, parts, entries: [], error: failure(reason) });
      });
    return () => {
      active = false;
    };
  }, [host, token, parts, readPage]);

  async function run(work: () => Promise<void>) {
    if (acting.current) return;
    acting.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      await work();
    } catch (reason) {
      setMessage({ token, text: failure(reason), error: true });
    } finally {
      acting.current = false;
      setPending(false);
    }
  }

  const choose = () => void run(workspace.choose);
  const text = message?.token === token ? message : undefined;
  if (!folder || !host)
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('本机文件')}
        description={
          text?.error ? (
            <StatusNotice as="span" tone="error" role="alert">
              {text.text}
            </StatusNotice>
          ) : (
            interfaceCopy('选择此电脑上的文件夹以浏览其中的文件。')
          )
        }
        actions={
          <PrimaryActionButton
            icon={<FolderOpen size={18} aria-hidden />}
            disabled={busy}
            onClick={choose}
          >
            {interfaceCopy('打开文件夹')}
          </PrimaryActionButton>
        }
      />
    );

  const navigate = (next: string[]) => workspace.update(folder.token, { parts: next });
  const entries = listing?.entries ?? [];
  const openSystem = (name: string, parent = folder.parts) =>
    void run(async () => {
      const result = await host.open(folder.token, [...parent, name]);
      setMessage({
        token,
        text: interfaceCopy(
          result === 'opened' ? '已用默认应用打开文件。' : '已在系统文件管理器中定位文件。'
        )
      });
    });
  const treeParts = selectedFile?.parts ?? folder.parts;
  const folderPath = treeParts.map((name, index) =>
    treeEntry(treeParts.slice(0, index), { name, kind: 'directory' })
  );
  const previewFile = (name: string, parent = folder.parts) =>
    setPreview({ token: folder.token, parts: parent, origin: folder.parts, name, open: true });
  const openTreeFile = (entry: LocalTreeEntry) => {
    const parent = entry.parts.slice(0, -1);
    if (host.read) previewFile(entry.name, parent);
    else
      void run(async () => {
        await host.open(folder.token, entry.parts);
      });
  };
  const startCreate = (target: string[]) => {
    setMessage(undefined);
    setFolderName('');
    setCreating({ token: folder.token, parts: target, origin: folder.parts });
  };
  const creatingHere =
    creating?.token === folder.token && creating.origin === folder.parts && folder.trusted;
  return (
    <>
      <PageHeader
        title={interfaceCopy('本机文件')}
        actions={
          <>
            <Button
              variant="outlined"
              icon={<FolderOpen size={16} aria-hidden />}
              disabled={busy}
              onClick={choose}
            >
              {interfaceCopy('打开文件夹')}
            </Button>
            <IconButton
              label={interfaceCopy('关闭文件夹 {{v0}}', { v0: folder.name })}
              icon={<X size={16} aria-hidden />}
              disabled={busy}
              onClick={() => void run(() => workspace.close(folder.token))}
            />
          </>
        }
      />
      <ListToolbar>
        {compact && shortcuts.length > 1 && (
          <Select
            aria-label={interfaceCopy('已打开的文件夹')}
            value={folder.token}
            onChange={workspace.select}
            options={shortcuts.map((item) => ({
              value: item.token,
              label: folderShortcutLabel(item, shortcuts)
            }))}
          />
        )}
        <span>{interfaceCopy(folder.trusted ? '已信任此文件夹' : '仅浏览')}</span>
        {host.supportsDocumentOpen !== false && (
          <Button
            variant="outlined"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await host.setTrust(folder.token, !folder.trusted);
                workspace.update(result.token, { trusted: result.trusted });
              })
            }
          >
            {interfaceCopy(folder.trusted ? '撤销信任' : '信任此文件夹')}
          </Button>
        )}
      </ListToolbar>
      {text && !text.error && <p role="status">{text.text}</p>}
      <div className="file-directory-workspace">
        <FileNavigationRail key={folder.token}>
          <FileNavigator
            browseOnClick
            rootLabel={folder.name}
            onRoot={() => {
              setPreview(undefined);
              navigate([]);
            }}
            dismissOnFolder
            label={folder.name}
            load={loadTree}
            revision={revision}
            selectedKey={
              selectedFile
                ? JSON.stringify([...selectedFile.parts, selectedFile.name])
                : folderPath.at(-1)?.key
            }
            reveal={selectedFile ? folderPath : folderPath.slice(0, -1)}
            menu={(entry) => {
              if (entry && !entry.folder)
                return [
                  {
                    key: 'system-open',
                    label: interfaceCopy('在系统中打开'),
                    onClick: () => openSystem(entry.name, entry.parts.slice(0, -1))
                  }
                ];
              const target = entry?.parts ?? [];
              return [
                ...(host.createFolder && folder.trusted
                  ? [
                      {
                        key: 'create-folder',
                        label: interfaceCopy('新建文件夹'),
                        onClick: () => startCreate(target)
                      }
                    ]
                  : []),
                ...(host.revealFolder
                  ? [
                      {
                        key: 'reveal',
                        label: interfaceCopy('在系统中定位文件夹'),
                        onClick: () => void run(() => host.revealFolder!(folder.token, target))
                      }
                    ]
                  : [])
              ];
            }}
            onFolder={(entry) => {
              setPreview(undefined);
              navigate(entry.parts);
            }}
            onOpen={openTreeFile}
          />
        </FileNavigationRail>
        <MaterialPreviewLayout
          replaceList
          previewKey={
            visiblePreview &&
            JSON.stringify([visiblePreview.token, ...visiblePreview.parts, visiblePreview.name])
          }
          onReturn={closePreview}
          preview={
            visiblePreview && (
              <>
                <MaterialDetailHeader
                  title={visiblePreview.name}
                  backLabel={interfaceCopy('返回文件列表')}
                  onBack={closePreview}
                  meta={[folder.name, ...visiblePreview.parts].join(' / ')}
                  actions={
                    <Button onClick={() => openSystem(visiblePreview.name, visiblePreview.parts)}>
                      {interfaceCopy('在系统中打开')}
                    </Button>
                  }
                />
                <FileVisualPreview
                  key={JSON.stringify([
                    visiblePreview.token,
                    visiblePreview.parts,
                    visiblePreview.name
                  ])}
                  sourceKey={JSON.stringify([
                    visiblePreview.token,
                    visiblePreview.parts,
                    visiblePreview.name
                  ])}
                  name={visiblePreview.name}
                  mediaType=""
                  loadBlob={readPreview}
                />
              </>
            )
          }
        >
          <FileSystemExplorer
            key={folder.token}
            browse
            label={folder.name}
            items={(host.listPage ? entries : entries.slice(0, limit)).map((entry) => ({
              ...entry,
              id: entry.name,
              folder: entry.kind === 'directory',
              canPreview: entry.kind !== 'link',
              size: entry.sizeBytes === undefined ? undefined : formatByteSize(entry.sizeBytes),
              modified: entry.modifiedAt
                ? new Date(entry.modifiedAt).toLocaleString(interfaceLocale(), {
                    dateStyle: 'short',
                    timeStyle: 'short'
                  })
                : undefined,
              type: interfaceCopy(
                entry.kind === 'directory'
                  ? '文件夹'
                  : entry.kind === 'link'
                    ? '符号链接'
                    : entry.kind === 'document'
                      ? '文档'
                      : '文件'
              )
            }))}
            toolbar={
              <>
                {host.createFolder && folder.trusted && (
                  <Button
                    disabled={busy}
                    icon={<FolderPlus size={16} />}
                    onClick={() => startCreate(folder.parts)}
                  >
                    {interfaceCopy('新建文件夹')}
                  </Button>
                )}
                {host.revealFolder && (
                  <Button
                    onClick={() => void run(() => host.revealFolder!(folder.token, folder.parts))}
                  >
                    {interfaceCopy('在系统中定位文件夹')}
                  </Button>
                )}
              </>
            }
            columns={
              entries.some((entry) => entry.modifiedAt) ? ['type', 'modified', 'size'] : ['type']
            }
            columnLabels={{ type: interfaceCopy('类型') }}
            path={folder.parts.map((name, index) => ({ id: String(index + 1), name }))}
            onNavigate={(id) => navigate(folder.parts.slice(0, Number(id)))}
            onOpen={(item) => {
              const next = [...folder.parts, item.name];
              if (item.kind === 'directory') navigate(next);
              else if (host.read && item.kind !== 'link') previewFile(item.name);
              else openSystem(item.name);
            }}
            onPreview={host.read ? (item) => previewFile(item.name) : undefined}
            itemMenu={(item) =>
              item && !item.folder
                ? [
                    {
                      key: 'system-open',
                      label: interfaceCopy('在系统中打开'),
                      onClick: () => openSystem(item.name)
                    }
                  ]
                : []
            }
            loading={!listing}
            error={listing?.error ?? (text?.error ? text.text : '')}
            onRefresh={() => setRevision((value) => value + 1)}
            rememberScroll={false}
            showItemCount={false}
            centerEmpty
            emptyText={interfaceCopy('此文件夹为空')}
            footer={
              ((!host.listPage && limit < entries.length) || listing?.next) && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (!listing?.next || !host.listPage) {
                      setLimit(limit + 200);
                      return;
                    }
                    const cursor = listing.next;
                    void run(async () => {
                      const page = await readPage(folder.parts, cursor);
                      setDirectory((current) =>
                        current === listing
                          ? {
                              ...listing,
                              entries: [...listing.entries, ...page.entries],
                              next: page.next
                            }
                          : current
                      );
                    });
                  }}
                >
                  {interfaceCopy('加载更多')}
                </Button>
              )
            }
          />
        </MaterialPreviewLayout>
      </div>
      <Modal
        open={creatingHere}
        title={interfaceCopy('新建文件夹')}
        okText={interfaceCopy('创建')}
        cancelText={interfaceCopy('取消')}
        confirmLoading={pending}
        okButtonProps={{
          disabled:
            !folderName.trim() ||
            /[/\\]/.test(folderName) ||
            ['.', '..'].includes(folderName.trim())
        }}
        onCancel={() => !busy && setCreating(undefined)}
        onOk={() =>
          void run(async () => {
            if (
              creatingHere &&
              (await host.createFolder?.(folder.token, creating.parts, folderName.trim()))
            ) {
              setRevision((value) => value + 1);
              setCreating(undefined);
            }
          })
        }
      >
        {creatingHere && <p>{[folder.name, ...creating.parts].join(' / ')}</p>}
        <Input
          autoFocus
          aria-label={interfaceCopy('文件夹名称')}
          value={folderName}
          maxLength={255}
          onChange={(e) => setFolderName(e.target.value)}
        />
        {text?.error && (
          <StatusNotice as="p" tone="error" role="alert">
            {text.text}
          </StatusNotice>
        )}
      </Modal>
    </>
  );
}
