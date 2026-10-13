import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useRef, useState } from 'react';
import { Files, FileSpreadsheet, FileText, Presentation } from 'lucide-react';
import { downloadAgentAttachment } from '../api/agentAttachments';
import {
  attachmentDisplayName,
  documentFormatOf,
  isPreviewableFormat
} from './attachmentPresentation';
import { useOfficePreview } from './OfficePreview';
import './MessageFileGroup.css';

export interface GroupedFile {
  attachmentId: string;
  fallbackName: string;
}

/** One "已生成 N 个文件" card for attachment-only reply paragraphs, mirroring
 * the batch file-edit pattern of the collaboration surface. */
export function MessageFileGroup({ files }: { files: GroupedFile[] }) {
  const { openOfficePreview } = useOfficePreview();
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(false);
  if (!files.length) return null;
  const download = async (attachmentId: string, name: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusyId(attachmentId);
    setError('');
    try {
      await downloadAgentAttachment(attachmentId, name);
    } catch {
      setError('文件下载失败，请重试。');
    } finally {
      pending.current = false;
      setBusyId('');
    }
  };
  return (
    <section className="message-file-group" aria-label={`已生成 ${files.length} 个文件`}>
      <header className="message-file-group-head">
        <Files size={15} aria-hidden />
        <span>已生成 {files.length} 个文件</span>
      </header>
      <ul className="message-file-group-list">
        {files.map((file) => {
          const name = attachmentDisplayName(undefined, file.fallbackName);
          const format = documentFormatOf(name);
          const previewable = isPreviewableFormat(format);
          const Icon =
            format === 'pptx'
              ? Presentation
              : format === 'xlsx'
                ? FileSpreadsheet
                : format === 'docx' || format === 'pdf'
                  ? FileText
                  : Files;
          return (
            <li key={file.attachmentId}>
              <span className={`message-file-group-icon is-${format}`}>
                <Icon size={15} aria-hidden />
              </span>
              <strong title={name}>{name}</strong>
              <span className="message-file-group-actions">
                {previewable ? (
                  <ControlButton
                    htmlType="button"
                    aria-label={`查看 ${name}`}
                    onClick={() => openOfficePreview({ attachmentId: file.attachmentId, name })}
                  >
                    查看
                  </ControlButton>
                ) : null}
                <ControlButton
                  htmlType="button"
                  disabled={busyId === file.attachmentId}
                  aria-busy={busyId === file.attachmentId || undefined}
                  aria-label={`下载 ${name}`}
                  onClick={() => void download(file.attachmentId, name)}
                >
                  {busyId === file.attachmentId ? '下载中' : '下载'}
                </ControlButton>
              </span>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p className="message-file-group-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
