import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Button, Modal, UnifiedSearchInput } from '@keeco/components/basic';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { readFileDirectory, type FileEntry, type FileList } from './FileEntries';
import './OpenDocumentDialog.css';

/** A transient open action. File management belongs to the Files application. */
export function OpenDocumentDialog({
  onOpen,
  onClose
}: {
  onOpen: (entry: FileEntry) => boolean | Promise<boolean>;
  onClose: () => void;
}) {
  useInterfaceLanguage();
  const [folderId, setFolderId] = useState('');
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<FileList>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; entry?: FileEntry }>();
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void readFileDirectory(folderId, offset, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted)
          setDirectory((current) =>
            offset && current ? { ...value, data: [...current.data, ...value.data] } : value
          );
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError({
            message: cause instanceof Error ? cause.message : interfaceCopy('文件暂时无法加载')
          });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, retry]);
  const navigate = (id: string) => {
    setFolderId(id);
    setOffset(0);
    setDirectory(undefined);
    setQuery('');
  };
  const open = async (entry: FileEntry) => {
    if (openingRef.current) return;
    if (entry.kind === 'folder') {
      navigate(entry.id);
      return;
    }
    openingRef.current = true;
    setOpening(true);
    setError(undefined);
    try {
      if (await onOpen(entry)) {
        if (mounted.current) onClose();
      } else if (mounted.current)
        setError({ entry, message: interfaceCopy('文档未打开，请重试或选择其他文档。') });
    } catch (cause) {
      if (mounted.current)
        setError({
          entry,
          message: cause instanceof Error ? cause.message : interfaceCopy('文档未打开，请重试。')
        });
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpening(false);
    }
  };
  const items =
    directory?.data.filter((entry) =>
      entry.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    ) ?? [];
  const ancestors = directory?.ancestors ?? [];
  return (
    <Modal
      open
      title={interfaceCopy('打开文档')}
      overlaySize="standard"
      footer={null}
      onCancel={onClose}
      closable={!opening}
      keyboard={!opening}
      mask={{ closable: !opening }}
      destroyOnHidden
    >
      <div className="open-document-picker" aria-busy={loading || opening}>
        <nav className="open-document-path" aria-label={interfaceCopy('选择文档的位置')}>
          {folderId ? (
            <Button
              type="text"
              aria-label={interfaceCopy('返回上级文件夹')}
              disabled={opening}
              onClick={() => navigate(ancestors.at(-2)?.id ?? '')}
            >
              <ArrowLeft size={16} />
            </Button>
          ) : null}
          <Button
            type="text"
            disabled={opening || !folderId}
            aria-current={!folderId ? 'location' : undefined}
            onClick={() => navigate('')}
          >
            {interfaceCopy('会话产物')}
          </Button>
          {ancestors.map((part, index) => (
            <span key={part.id}>
              <ChevronRight size={12} aria-hidden />
              <Button
                type="text"
                disabled={opening || part.id === folderId}
                aria-current={index === ancestors.length - 1 ? 'location' : undefined}
                onClick={() => navigate(part.id)}
              >
                {part.name}
              </Button>
            </span>
          ))}
        </nav>
        <UnifiedSearchInput
          autoFocus
          aria-label={interfaceCopy('筛选当前文件夹')}
          placeholder={interfaceCopy('按名称筛选当前文件夹')}
          value={query}
          disabled={opening}
          onChange={setQuery}
          allowClear
        />
        {error ? (
          <StatusNotice as="div" tone="error" role="alert" className="open-document-notice">
            {error.message}
            {!opening ? (
              <Button
                type="text"
                onClick={() =>
                  error.entry ? void open(error.entry) : setRetry((value) => value + 1)
                }
              >
                {interfaceCopy('重试')}
              </Button>
            ) : null}
          </StatusNotice>
        ) : null}
        <ul className="open-document-list" aria-label={interfaceCopy('可打开的文档')}>
          {items.map((entry) => (
            <li key={`${entry.kind}:${entry.id}`}>
              <Button
                type="text"
                disabled={opening || loading}
                onClick={() => void open(entry)}
                title={entry.name}
              >
                <FileTypeIcon
                  name={entry.name}
                  mediaType={entry.mediaType}
                  folder={entry.kind === 'folder'}
                  size={24}
                />
                <span className="open-document-name">{entry.name}</span>
                <span className="open-document-kind">
                  {entry.kind === 'folder'
                    ? interfaceCopy('文件夹')
                    : entry.kind === 'document'
                      ? interfaceCopy('文档')
                      : interfaceCopy('附件')}
                </span>
              </Button>
            </li>
          ))}
        </ul>
        {loading ? (
          <StatusNotice as="p" tone="loading" role="status">
            {interfaceCopy('正在加载…')}
          </StatusNotice>
        ) : !items.length && !error ? (
          <StatusNotice as="p" tone={query ? 'neutral' : 'info'} className="open-document-notice">
            {query
              ? interfaceCopy('当前已加载的文件中没有匹配项')
              : interfaceCopy('这里还没有文件')}
          </StatusNotice>
        ) : null}
        {directory?.hasMore ? (
          <Button
            type="text"
            disabled={loading || opening || Boolean(error && !error.entry)}
            onClick={() => setOffset((value) => value + 100)}
          >
            {interfaceCopy('加载更多文件')}
          </Button>
        ) : null}
        {opening ? (
          <StatusNotice as="p" tone="loading" role="status">
            {interfaceCopy('正在打开文档…')}
          </StatusNotice>
        ) : null}
      </div>
    </Modal>
  );
}
