import { Dropdown } from 'antd';
import { Download, MoreHorizontal, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  downloadAgentAttachment,
  getAgentAttachment,
  retryAgentAttachmentParsing
} from '../api/agentAttachments';
import type { AgentAttachmentView } from '../api/types';
import {
  attachmentDisplayName,
  documentFormatOf,
  isPreviewableFormat
} from './attachmentPresentation';
import { attachmentTypeBadge, formatAttachmentSize } from '../ui/composerAttachments';
import { useOfficePreview } from './OfficePreview';
import './MessageFileCard.css';

export function MessageFileCard({
  attachmentId,
  fallbackName
}: {
  attachmentId: string;
  fallbackName: string;
}) {
  const [file, setFile] = useState<AgentAttachmentView>();
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState('');
  const { openOfficePreview } = useOfficePreview();
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setFile(undefined);
    const load = () => {
      void getAgentAttachment(attachmentId)
        .then((value) => {
          if (!active) return;
          setFile(value);
          if (value.status === 'pending') timer = setTimeout(load, 3000);
        })
        .catch(() => {
          /* Missing metadata must not prevent an authenticated download. */
        });
    };
    load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [attachmentId]);
  const name = attachmentDisplayName(file, fallbackName);
  const format = documentFormatOf(name, file?.mediaType);
  const previewable = isPreviewableFormat(format);
  const structuredOffice = format === 'docx' || format === 'xlsx' || format === 'pptx';
  const badge = attachmentTypeBadge(name);
  const size = file?.sizeBytes ? formatAttachmentSize(file.sizeBytes) : undefined;
  const updatedAt = attachmentUpdatedAt(file?.createdAt);
  const parseStatus =
    file?.status === 'failed'
      ? file.parseDiagnostic === 'parser_unavailable'
        ? '解析器暂不可用'
        : '解析失败'
      : file?.status === 'pending'
        ? '待解析'
        : file?.status === 'partial'
          ? file.parseDiagnostic === 'visual_only'
            ? '图像已保留，文字未识别'
            : file.parseDiagnostic === 'text_extraction_limit' && format === 'pdf'
              ? '全文提取超出上限，可按页读取'
              : file.parseDiagnostic === 'text_unavailable'
                ? structuredOffice
                  ? '全文文字不可用，可按结构读取'
                  : '原件已保留，未提取到文字'
                : file.parseDiagnostic === 'text_extraction_failed' && structuredOffice
                  ? '全文提取失败，可按结构读取'
                  : '原件已保留，内容未解析'
          : file?.status === 'ready' &&
              (file.parseRoute === 'pptx_xml_fallback' ||
                file.parseDiagnostic === 'pptx_xml_text_fallback')
            ? '已用幻灯片文字回退'
            : file?.status === 'ready' && file.parseRoute === 'pdf_visible_crop_bbox'
              ? '文字按可见页面提取'
              : '';
  const metadata = [format === 'other' ? '' : format.toUpperCase(), size, parseStatus, updatedAt]
    .filter(Boolean)
    .join(' · ');
  const download = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await downloadAgentAttachment(attachmentId, name);
    } catch {
      setError('文件下载失败，请重试。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const retryParsing = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setRetrying(true);
    setError('');
    try {
      const updated = await retryAgentAttachmentParsing(attachmentId);
      setFile(updated);
      if (updated.status === 'failed') setError('文件仍无法解析，原件可继续下载。');
      if (updated.status === 'partial') {
        const office = documentFormatOf(updated.name, updated.mediaType);
        setError(
          office === 'pdf' && updated.parseDiagnostic === 'text_extraction_limit'
            ? '全文提取仍超出上限，可打开原件或按页读取。'
            : (office === 'docx' || office === 'xlsx' || office === 'pptx') &&
                (updated.parseDiagnostic === 'text_unavailable' ||
                  updated.parseDiagnostic === 'text_extraction_failed')
              ? '全文文字仍不可用，可打开原件或按结构读取。'
              : '原件仍可下载，当前解析器未提供正文。'
        );
      }
    } catch {
      setError('重新解析失败，原件仍可下载。');
    } finally {
      pending.current = false;
      setBusy(false);
      setRetrying(false);
    }
  };
  const open = () => {
    if (previewable) openOfficePreview({ attachmentId, name });
    else void download();
  };
  return (
    <section className="message-file-attachment" aria-label={`文件：${name}`}>
      <div className="message-file-card">
        <button
          type="button"
          className="message-file-card-main"
          onClick={open}
          disabled={busy}
          aria-label={`${previewable ? '打开' : '下载'} ${name}`}
          aria-busy={busy || undefined}
        >
          <span className={`message-file-card-icon is-${badge.tone}`} aria-hidden>
            {badge.letter}
          </span>
          <span className="message-file-card-info">
            <strong title={name}>{name}</strong>
            <small>{retrying ? '解析中…' : busy ? '下载中…' : metadata || '文件'}</small>
          </span>
        </button>
        <div className="message-file-card-actions">
          {file?.status === 'failed' || file?.status === 'pending' || file?.status === 'partial' ? (
            <button
              type="button"
              disabled={busy}
              aria-label={`重新解析 ${name}`}
              onClick={() => void retryParsing()}
            >
              <RotateCcw size={17} aria-hidden />
            </button>
          ) : null}
          {previewable ? (
            <button
              type="button"
              disabled={busy}
              aria-label={`下载 ${name}`}
              onClick={() => void download()}
            >
              <Download size={17} aria-hidden />
            </button>
          ) : null}
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                ...(previewable ? [{ key: 'open', label: '打开' }] : []),
                ...(file?.status === 'failed' ||
                file?.status === 'pending' ||
                file?.status === 'partial'
                  ? [{ key: 'retry', label: '重新解析' }]
                  : []),
                { key: 'download', label: '下载' }
              ],
              onClick: ({ key }) => {
                if (key === 'open') open();
                else if (key === 'retry') void retryParsing();
                else void download();
              }
            }}
          >
            <button type="button" aria-label={`更多文件操作 ${name}`}>
              <MoreHorizontal size={17} aria-hidden />
            </button>
          </Dropdown>
        </div>
      </div>
      {error ? (
        <span className="message-file-card-error" role="alert">
          {error}
        </span>
      ) : null}
    </section>
  );
}

function attachmentUpdatedAt(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `更新于 ${new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date)}`;
}
