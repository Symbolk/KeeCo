import { useEffect, useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { Download } from 'lucide-react';
import {
  getAgentAttachment,
  downloadAgentAttachment,
  readAgentAttachmentBlob
} from '../../shared/api/agentAttachments';
import type { AgentAttachmentView } from '../../shared/api/types';
import { OfficePreviewSurface } from '../../shared/agent/OfficePreview';
import { artifactImageType, artifactKind, formatByteSize } from './artifactPayload';
import { ArtifactIcon } from './ArtifactPreview';
import { HtmlArtifactFrame } from './HtmlArtifactPreview';

const PREVIEW_LIMIT = 10 * 1024 * 1024;
const THUMBNAIL_LIMIT = 4 * 1024 * 1024;

/** Reads the stored bytes once; images become an object URL, HTML becomes text. */
function useAttachmentContent(
  attachmentId: string | undefined,
  as: 'url' | 'text',
  mediaType?: string
): { url?: string; text?: string; error?: string } {
  const [state, setState] = useState<{ url?: string; text?: string; error?: string }>({});
  useEffect(() => {
    if (!attachmentId) return;
    const controller = new AbortController();
    let url: string | undefined;
    setState({});
    void readAgentAttachmentBlob(attachmentId, controller.signal)
      .then(async (blob) => {
        if (controller.signal.aborted) return;
        if (as === 'text') {
          const text = await blob.text();
          if (!controller.signal.aborted) setState({ text });
          return;
        }
        url = URL.createObjectURL(mediaType ? new Blob([blob], { type: mediaType }) : blob);
        setState({ url });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ error: '附件读取失败，请下载后查看。' });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachmentId, as, mediaType]);
  return state;
}

function AttachmentBody({ attachment }: { attachment: AgentAttachmentView }) {
  const kind = artifactKind(attachment.name, attachment.mediaType);
  const visual = kind === 'image' || kind === 'svg';
  const readable = attachment.sizeBytes <= PREVIEW_LIMIT;
  const image = useAttachmentContent(
    visual && readable ? attachment.id : undefined,
    'url',
    artifactImageType(attachment.name, attachment.mediaType)
  );
  const page = useAttachmentContent(
    kind === 'html' && readable ? attachment.id : undefined,
    'text'
  );
  if (readable && (visual || kind === 'html')) {
    const { error } = visual ? image : page;
    if (error)
      return (
        <p role="alert" className="sess-attachment-placeholder">
          {error}
        </p>
      );
    if (visual && image.url)
      return (
        <div className="sess-attachment-stage sess-artifact-canvas">
          <img src={image.url} alt={attachment.name} />
        </div>
      );
    if (kind === 'html' && page.text !== undefined)
      return (
        <div className="sess-attachment-stage">
          <HtmlArtifactFrame source={page.text} name={attachment.name} />
        </div>
      );
    return (
      <p role="status" className="sess-attachment-placeholder">
        正在读取附件…
      </p>
    );
  }
  if (attachment.preview) return <pre className="sess-attachment-text">{attachment.preview}</pre>;
  return (
    <p className="sess-attachment-placeholder">
      {readable ? '这种文件暂时无法在页面中预览，可以下载查看。' : '文件较大，请下载后查看。'}
    </p>
  );
}

export function SessionAttachmentPreview({
  attachment,
  onClose
}: {
  attachment: AgentAttachmentView;
  onClose: () => void;
}) {
  const office = /\.(pdf|docx|xlsx|pptx|md|markdown|txt)$/i.test(attachment.name);
  const [error, setError] = useState('');
  const kind = artifactKind(attachment.name, attachment.mediaType);
  const wide = ['image', 'svg', 'html'].includes(kind);
  return (
    <Modal
      open
      title={
        office ? (
          '附件预览'
        ) : (
          <div className="sess-attachment-title">
            <span className="sess-artifact-glyph" data-kind={kind}>
              <ArtifactIcon kind={kind} size={16} />
            </span>
            <span className="sess-attachment-title-text">
              <strong>{attachment.name}</strong>
              <small>{formatByteSize(attachment.sizeBytes)}</small>
            </span>
            <button
              type="button"
              className="sess-attachment-download"
              aria-label="下载附件"
              title="下载附件"
              onClick={() => {
                setError('');
                void downloadAgentAttachment(attachment.id, attachment.name).catch(() =>
                  setError('附件下载失败，请重试。')
                );
              }}
            >
              <Download size={16} aria-hidden />
            </button>
          </div>
        )
      }
      footer={null}
      width={office ? '90vw' : wide ? 'min(90vw, 960px)' : 640}
      className={office ? 'sess-artifact-document-modal' : 'sess-attachment-modal'}
      closable={!office}
      keyboard={!office}
      mask={{ closable: !office }}
      onCancel={onClose}
      destroyOnHidden
    >
      {office ? (
        <OfficePreviewSurface
          attachmentId={attachment.id}
          name={attachment.name}
          onClose={onClose}
          agentEditing={false}
        />
      ) : (
        <>
          <AttachmentBody attachment={attachment} />
          {error ? (
            <p role="alert" className="sess-attachment-error">
              {error}
            </p>
          ) : null}
        </>
      )}
    </Modal>
  );
}

/** Attachment names and bytes come from the authorized attachment endpoint. */
export function SessionAttachment({ attachmentId }: { attachmentId: string }) {
  const [attachment, setAttachment] = useState<AgentAttachmentView>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setAttachment(undefined);
    setFailed(false);
    void getAgentAttachment(attachmentId)
      .then((value) => {
        if (active) setAttachment(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attachmentId]);
  const kind = attachment ? artifactKind(attachment.name, attachment.mediaType) : 'other';
  const thumbnail =
    !!attachment && (kind === 'image' || kind === 'svg') && attachment.sizeBytes <= THUMBNAIL_LIMIT;
  const { url } = useAttachmentContent(
    thumbnail ? attachment.id : undefined,
    'url',
    thumbnail ? artifactImageType(attachment.name, attachment.mediaType) : undefined
  );
  return (
    <>
      <button
        type="button"
        className="sess-attachment"
        data-visual={url ? true : undefined}
        disabled={!attachment}
        onClick={() => setOpen(true)}
      >
        {url ? (
          <img className="sess-attachment-thumb" src={url} alt="" />
        ) : (
          <span className="sess-artifact-glyph" data-kind={kind}>
            <ArtifactIcon kind={kind} size={14} />
          </span>
        )}
        <span className="sess-attachment-name">
          {attachment?.name ?? (failed ? '附件不可读取' : '正在读取附件…')}
        </span>
      </button>
      {open && attachment ? (
        <SessionAttachmentPreview attachment={attachment} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
