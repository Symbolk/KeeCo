import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import type { DesktopLocalEntry, DesktopLocalFilePage } from '@keeco/contracts';
import {
  Button,
  ContentState,
  IconButton,
  PrimaryActionButton,
  Select
} from '@keeco/components/basic';
import { ListToolbar, PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useCompactViewport } from '@keeco/shared/hooks/useCompactViewport';
import { FolderOpen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FileSystemExplorer } from './FileSystemExplorer';
import { folderShortcutLabel, useLocalFolders } from './LocalFolders';

function failure(reason: unknown) {
  const message = reason instanceof Error ? reason.message : '';
  return interfaceCopy(
    message.includes('local_path_link')
      ? '请用「打开文件夹」选择链接指向的位置。'
      : message.includes('local_open_failed')
        ? '未能打开文件，请检查默认应用后重试。'
        : '无法访问，请检查文件是否仍在原处及系统访问权限，然后刷新或重新选择文件夹。'
  );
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
  const acting = useRef(false);
  const listing = directory?.token === token && directory?.parts === parts ? directory : undefined;
  const busy = pending || workspace.choosing;

  useEffect(() => {
    if (!host || !token || !parts) return;
    let active = true;
    setDirectory(undefined);
    setLimit(200);
    setMessage(undefined);
    const firstPage = async (): Promise<DesktopLocalFilePage> => {
      if (host.listPage) return host.listPage(token, parts);
      const entries = await host.list(token, parts);
      const names = new Intl.Collator(undefined, { numeric: true });
      entries.sort(
        (a, b) =>
          Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
          names.compare(a.name, b.name)
      );
      return { entries, next: null };
    };
    void firstPage()
      .then((page) => {
        if (active) setDirectory({ token, parts, ...page });
      })
      .catch((reason) => {
        if (active) setDirectory({ token, parts, entries: [], error: failure(reason) });
      });
    return () => {
      active = false;
    };
  }, [host, token, parts, revision]);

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
      {text && !text.error && (
        <StatusNotice as="p" tone="info" role="status">
          {text.text}
        </StatusNotice>
      )}
      <FileSystemExplorer
        key={folder.token}
        browse
        label={folder.name}
        items={(host.listPage ? entries : entries.slice(0, limit)).map((entry) => ({
          ...entry,
          id: entry.name,
          folder: entry.kind === 'directory',
          type: interfaceCopy(
            entry.kind === 'directory'
              ? '文件夹'
              : entry.kind === 'link'
                ? '符号链接'
                : entry.kind === 'document' && folder.trusted
                  ? '默认应用'
                  : '系统文件管理器'
          )
        }))}
        columns={['type']}
        columnLabels={{ type: interfaceCopy('打开方式') }}
        path={folder.parts.map((name, index) => ({ id: String(index + 1), name }))}
        onNavigate={(id) => navigate(folder.parts.slice(0, Number(id)))}
        onOpen={(item) => {
          const next = [...folder.parts, item.name];
          if (item.kind === 'directory') navigate(next);
          else
            void run(async () => {
              const result = await host.open(folder.token, next);
              setMessage({
                token,
                text: interfaceCopy(
                  result === 'opened' ? '已用默认应用打开文件。' : '已在系统文件管理器中定位文件。'
                )
              });
            });
        }}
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
                  const page = await host.listPage!(folder.token, folder.parts, cursor);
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
    </>
  );
}
