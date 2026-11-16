import { SessionMediaFile } from './SessionMedia';
import { singleImageFit } from '@keeco/components/advanced/conversation/dsh/single-image-fit';
import { useRemoteSession } from './SessionAccess';
import { createRemoteSessionAttachments } from './remoteSessionAttachments';
import { ConversationContentButton } from '@keeco/components/advanced/ConversationContent';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getAgentAttachment, readAgentAttachmentBlob } from '../../shared/api/agentAttachments';
import type { AgentAttachmentView } from '../../shared/api/types';
import { FilePreviewDialog } from '../workspace/FilePreviewDialog';
import { useFileOpen } from '../../shared/pluginUI/fileNavigation';
import type { FileEntry } from '../workspace/FileEntries';
import { artifactImageType, artifactKind } from '../../shared/domain/artifactPayload';

const THUMBNAIL_LIMIT = 4 * 1024 * 1024;

/** Reads the stored bytes once; images become an object URL, HTML becomes text. */
function useAttachmentContent(
  attachmentId: string | undefined,
  as: 'url' | 'text',
  mediaType?: string,
  readBlob: typeof readAgentAttachmentBlob = readAgentAttachmentBlob
): { url?: string; text?: string; error?: string } {
  const [state, setState] = useState<{ url?: string; text?: string; error?: string }>({});
  useEffect(() => {
    if (!attachmentId) return;
    const controller = new AbortController();
    let url: string | undefined;
    setState({});
    void readBlob(attachmentId, controller.signal)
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
  }, [attachmentId, as, mediaType, readBlob]);
  return state;
}

function attachmentEntry(attachment: AgentAttachmentView): FileEntry {
  return {
    id: attachment.id,
    kind: 'attachment',
    name: attachment.name,
    mediaType: attachment.mediaType,
    sizeBytes: attachment.sizeBytes,
    preview: attachment.preview,
    version: null,
    updatedAt: ''
  };
}
export function SessionAttachmentPreview({
  attachment,
  onClose,
  purpose = 'file'
}: {
  attachment: AgentAttachmentView;
  onClose: () => void;
  purpose?: 'input' | 'file';
}) {
  const remote = useRemoteSession();
  const transport = useMemo(
    () => (remote ? createRemoteSessionAttachments(remote) : undefined),
    [remote]
  );
  const localOpen = useFileOpen();
  // Inspecting a pending input must return to its composer, without opening
  // a workspace tab or exposing delivery actions for the user's own upload.
  const openFile = remote || purpose === 'input' ? null : localOpen;
  const source = useMemo(
    () =>
      transport
        ? {
            read: (signal: AbortSignal) => transport.readBlob(attachment.id, signal),
            download: (signal?: AbortSignal) =>
              transport.download(attachment.id, attachment.name, signal)
          }
        : undefined,
    [transport, attachment.id, attachment.name]
  );
  const request = useRef('');
  const guard = useRef<(() => boolean | Promise<boolean>) | undefined>(undefined);
  useEffect(() => {
    if (!openFile || request.current === attachment.id) return;
    request.current = attachment.id;
    openFile(attachmentEntry(attachment));
    onClose();
  }, [attachment, openFile, onClose]);
  if (openFile) return null;
  return (
    <FilePreviewDialog
      purpose={purpose}
      entry={attachmentEntry(attachment)}
      source={source}
      onClose={async () => {
        if ((await guard.current?.()) !== false) onClose();
      }}
      registerCloseGuard={(value) => {
        guard.current = value;
      }}
    />
  );
}

/** Attachment names and bytes come from the authorized attachment endpoint. */
export function SessionAttachment({
  attachmentId,
  expectedContent,
  presentation
}: {
  attachmentId: string;
  presentation?: 'single-image';
  expectedContent?: Pick<AgentAttachmentView, 'contentDigest' | 'sizeBytes' | 'mediaType'>;
}) {
  const { contentDigest, sizeBytes, mediaType } = expectedContent ?? {};
  const remote = useRemoteSession();
  const transport = useMemo(
    () => (remote ? createRemoteSessionAttachments(remote) : undefined),
    [remote]
  );
  const localOpen = useFileOpen();
  const openFile = remote ? null : localOpen;
  const [attachment, setAttachment] = useState<AgentAttachmentView>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setAttachment(undefined);
    setFailed(false);
    void (transport ? transport.get(attachmentId) : getAgentAttachment(attachmentId))
      .then((value) => {
        if (!active) return;
        if (
          contentDigest &&
          (value.id !== attachmentId ||
            value.contentDigest.replace(/^sha256:/, '') !== contentDigest ||
            value.sizeBytes !== sizeBytes ||
            value.mediaType !== mediaType)
        ) {
          setFailed(true);
          return;
        }
        setAttachment(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attachmentId, transport, contentDigest, sizeBytes, mediaType]);
  const kind = attachment ? artifactKind(attachment.name, attachment.mediaType) : 'other';
  const thumbnail =
    !!attachment && (kind === 'image' || kind === 'svg') && attachment.sizeBytes <= THUMBNAIL_LIMIT;
  const { url } = useAttachmentContent(
    thumbnail ? attachment.id : undefined,
    'url',
    thumbnail ? artifactImageType(attachment.name, attachment.mediaType) : undefined,
    transport?.readBlob
  );
  const openAttachment = () => {
    if (attachment && openFile) openFile(attachmentEntry(attachment));
    else setOpen(true);
  };
  const preview = open && attachment && (
    <SessionAttachmentPreview attachment={attachment} onClose={() => setOpen(false)} />
  );
  if (attachment && kind !== 'image' && kind !== 'svg') {
    return (
      <>
        <SessionMediaFile
          key={attachment.id}
          media={{
            artifactId: attachment.id,
            mediaType: attachment.mediaType,
            fileName: attachment.name,
            sizeBytes: attachment.sizeBytes
          }}
          title={attachment.name}
          onOpen={openAttachment}
        />
        {preview}
      </>
    );
  }
  return (
    <>
      <ConversationContentButton
        kind="attachment"
        className="sess-attachment"
        data-visual={url ? true : undefined}
        disabled={!attachment}
        onClick={openAttachment}
      >
        {url ? (
          <img
            className="sess-attachment-thumb"
            src={url}
            alt=""
            onLoad={
              presentation === 'single-image'
                ? ({ currentTarget: image }) => {
                    const fit = singleImageFit({
                      width: image.naturalWidth,
                      height: image.naturalHeight
                    });
                    Object.assign(image.style, {
                      width: `${fit.width}px`,
                      height: `${fit.height}px`,
                      objectPosition: fit.objectPosition
                    });
                  }
                : undefined
            }
          />
        ) : (
          <FileTypeIcon name={attachment?.name ?? ''} mediaType={attachment?.mediaType} />
        )}
        <span className="sess-attachment-name" title={attachment?.name}>
          {attachment?.name ?? (failed ? '附件不可读取' : '正在读取附件…')}
        </span>
      </ConversationContentButton>
      {preview}
    </>
  );
}
