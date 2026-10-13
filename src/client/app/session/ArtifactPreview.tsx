import { Button as ControlButton } from '@keeco/components/basic/Controls';
/**
 * 统一 Session — shows a pinned file revision in the page. Every read goes
 * through the authorized resource-content route; HTML runs only in the
 * isolated frame, SVG only as an image, Markdown without raw HTML.
 */

import { useCallback, useEffect, useState, type JSX } from 'react';
import { File, FileCode2, FileImage, FileSpreadsheet, FileText, Presentation } from 'lucide-react';
import {
  FileMediaPreview,
  FileTextPreview,
  FileVisualPreview,
  filePreviewKind
} from '../workspace/FileVisualPreview';
import { OfficePreviewSurface, useOfficePreview } from '../../shared/agent/OfficePreview';
import { artifactImageType, artifactKind, type ArtifactKind } from './artifactPayload';
import {
  describeSessionResource,
  readSessionResourceBlob,
  readSessionResourceText,
  type SessionResourceDescription
} from './sessionApi';

export function useResourceDescription(
  sessionId: string,
  resourceId: string | undefined,
  versionRef: string | undefined
): { description?: SessionResourceDescription; failed: boolean } {
  const [state, setState] = useState<{
    key: string;
    description?: SessionResourceDescription;
    failed: boolean;
  }>();
  const key = `${sessionId}\n${resourceId}\n${versionRef}`;
  useEffect(() => {
    if (!resourceId || !versionRef) return;
    let active = true;
    void describeSessionResource(sessionId, resourceId, versionRef)
      .then((description) => {
        if (active) setState({ key, description, failed: false });
      })
      .catch(() => {
        if (active) setState({ key, failed: true });
      });
    return () => {
      active = false;
    };
  }, [key, sessionId, resourceId, versionRef]);
  return state?.key === key
    ? { description: state.description, failed: state.failed }
    : { failed: false };
}

function useResourceText(
  sessionId: string,
  resourceId: string,
  versionRef: string
): { text?: string; error?: string } {
  const [state, setState] = useState<{ text?: string; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    setState({});
    void readSessionResourceText(sessionId, resourceId, versionRef, controller.signal)
      .then((text) => {
        if (!controller.signal.aborted) setState({ text });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setState({ error: reason instanceof Error ? reason.message : '文件读取失败' });
      });
    return () => controller.abort();
  }, [sessionId, resourceId, versionRef]);
  return state;
}

export function useResourceObjectUrl(
  sessionId: string,
  resourceId: string | undefined,
  versionRef: string | undefined,
  mediaType: string | undefined
): { url?: string; error?: string } {
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  useEffect(() => {
    if (!resourceId || !versionRef || !mediaType) return;
    const controller = new AbortController();
    let url: string | undefined;
    setState({});
    void readSessionResourceBlob(sessionId, resourceId, versionRef, mediaType, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setState({ url });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setState({ error: reason instanceof Error ? reason.message : '图片读取失败' });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [sessionId, resourceId, versionRef, mediaType]);
  return state;
}

export function ArtifactIcon({ kind, size = 18 }: { kind: ArtifactKind; size?: number }) {
  const Icon =
    kind === 'html'
      ? FileCode2
      : kind === 'svg' || kind === 'image'
        ? FileImage
        : kind === 'sheet'
          ? FileSpreadsheet
          : kind === 'slides'
            ? Presentation
            : kind === 'other'
              ? File
              : FileText;
  return <Icon size={size} strokeWidth={1.6} aria-hidden />;
}

/** Whether a source view exists beside the rendered view. */
export function artifactHasSource(kind: ArtifactKind): boolean {
  return kind === 'html' || kind === 'svg' || kind === 'markdown';
}

function Loading() {
  return (
    <p role="status" className="sess-artifact-placeholder">
      正在读取…
    </p>
  );
}

function Failure({ message }: { message: string }) {
  return (
    <p role="alert" className="sess-artifact-placeholder" data-tone="error">
      {message}
    </p>
  );
}

function TextualPreview({
  sessionId,
  resourceId,
  versionRef,
  kind,
  name,
  mode
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  kind: ArtifactKind;
  name: string;
  mode: 'preview' | 'source';
}) {
  const { text, error } = useResourceText(sessionId, resourceId, versionRef);
  if (error) return <Failure message={error} />;
  if (text === undefined) return <Loading />;
  return (
    <FileTextPreview
      name={name}
      kind={filePreviewKind(name) === 'table' ? 'table' : kind}
      text={text}
      mode={mode}
    />
  );
}

function ImagePreview({
  sessionId,
  resourceId,
  versionRef,
  name,
  mediaType
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  name: string;
  mediaType: string;
}) {
  const { url, error } = useResourceObjectUrl(sessionId, resourceId, versionRef, mediaType);
  if (error) return <Failure message={error} />;
  if (!url) return <Loading />;
  return <FileMediaPreview name={name} kind="image" url={url} />;
}

function PdfPreview({
  sessionId,
  resourceId,
  versionRef,
  name
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  name: string;
}) {
  const { url, error } = useResourceObjectUrl(sessionId, resourceId, versionRef, 'application/pdf');
  if (error) return <Failure message={error} />;
  if (!url) return <Loading />;
  return <FileMediaPreview name={name} kind="pdf" url={url} />;
}

function DocumentPreview({
  documentId,
  name,
  onOfficeOpen,
  onClose
}: {
  documentId: string;
  name: string;
  onOfficeOpen?: () => void;
  onClose: () => void;
}) {
  const { openOfficePreview, officeWorkspaceAvailable } = useOfficePreview();
  if (!officeWorkspaceAvailable)
    return (
      <div className="sess-artifact-office">
        <OfficePreviewSurface
          documentId={documentId}
          name={name}
          onClose={onClose}
          agentEditing={false}
        />
      </div>
    );
  return (
    <div className="sess-artifact-placeholder">
      <p>在文档标签页查看和编辑当前内容。</p>
      <ControlButton
        htmlType="button"
        className="sess-text-button"
        onClick={async () => {
          if ((await openOfficePreview({ documentId, name })) !== false) onOfficeOpen?.();
        }}
      >
        打开当前文档
      </ControlButton>
    </div>
  );
}

function MediaResourcePreview({
  sessionId,
  resourceId,
  versionRef,
  description
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  description: SessionResourceDescription;
}) {
  const [error, setError] = useState('');
  const loadBlob = useCallback(
    (signal: AbortSignal) =>
      readSessionResourceBlob(
        sessionId,
        resourceId,
        versionRef,
        description.mediaType || 'application/octet-stream',
        signal
      ),
    [sessionId, resourceId, versionRef, description.mediaType]
  );
  return error ? (
    <Failure message={error} />
  ) : (
    <FileVisualPreview
      name={description.name || '文件'}
      mediaType={description.mediaType || ''}
      sizeBytes={description.contentLength}
      loadBlob={loadBlob}
      onFailure={setError}
    />
  );
}

export function ArtifactPreview({
  sessionId,
  resourceId,
  versionRef,
  description,
  mode,
  historical = false,
  onOfficeOpen,
  onClose
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  description: SessionResourceDescription;
  mode: 'preview' | 'source';
  historical?: boolean;
  onOfficeOpen?: () => void;
  onClose: () => void;
}): JSX.Element {
  const name = description.name || '文件';
  const kind = artifactKind(description.name, description.mediaType);
  if (['audio', 'video'].includes(filePreviewKind(name, description.mediaType)))
    return (
      <MediaResourcePreview
        sessionId={sessionId}
        resourceId={resourceId}
        versionRef={versionRef}
        description={description}
      />
    );
  if (kind === 'image' || (kind === 'svg' && mode === 'preview'))
    return (
      <ImagePreview
        sessionId={sessionId}
        resourceId={resourceId}
        versionRef={versionRef}
        name={name}
        mediaType={artifactImageType(description.name, description.mediaType)}
      />
    );
  if (['html', 'svg', 'markdown', 'text'].includes(kind))
    return (
      <TextualPreview
        sessionId={sessionId}
        resourceId={resourceId}
        versionRef={versionRef}
        kind={kind}
        name={name}
        mode={mode}
      />
    );
  if (historical && ['word', 'sheet', 'slides'].includes(kind))
    return (
      <p className="sess-artifact-placeholder">这份文件快照请下载查看；文档区显示的是当前内容。</p>
    );
  if (!historical && description.documentId && ['pdf', 'word', 'sheet', 'slides'].includes(kind))
    return (
      <DocumentPreview
        documentId={description.documentId}
        name={name}
        onClose={onClose}
        onOfficeOpen={onOfficeOpen}
      />
    );
  if (kind === 'pdf')
    return (
      <PdfPreview
        sessionId={sessionId}
        resourceId={resourceId}
        versionRef={versionRef}
        name={name}
      />
    );
  return (
    <div className="sess-artifact-placeholder" data-tone="document">
      <span className="sess-artifact-glyph">
        <ArtifactIcon kind={kind} size={28} />
      </span>
      <span>这种文件暂时无法在页面中预览，可以下载后查看。</span>
    </div>
  );
}
