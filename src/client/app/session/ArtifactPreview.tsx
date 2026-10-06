/**
 * 统一 Session — shows a pinned file revision in the page. Every read goes
 * through the authorized resource-content route; HTML runs only in the
 * isolated frame, SVG only as an image, Markdown without raw HTML.
 */

import { useEffect, useMemo, useState, type JSX } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { File, FileCode2, FileImage, FileSpreadsheet, FileText, Presentation } from 'lucide-react';
import { HtmlArtifactFrame } from './HtmlArtifactPreview';
import { OfficePreviewSurface, useOfficePreview } from '../../shared/agent/OfficePreview';
import {
  artifactImageType,
  artifactKind,
  artifactTypeLabel,
  type ArtifactKind
} from './artifactPayload';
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

function prettyText(text: string, name?: string): string {
  if (!/\.json$/i.test(name ?? '')) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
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
  const shown = useMemo(
    () => (text === undefined ? undefined : prettyText(text, name)),
    [text, name]
  );
  if (error) return <Failure message={error} />;
  if (shown === undefined) return <Loading />;
  if (mode === 'source' || kind === 'text' || kind === 'svg')
    return (
      <pre className="sess-artifact-source" aria-label={`${name} 源码`}>
        {shown}
      </pre>
    );
  if (kind === 'html') return <HtmlArtifactFrame source={shown} name={name} />;
  return (
    <article className="sess-artifact-doc sess-message-markdown" aria-label={name}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
        {shown}
      </ReactMarkdown>
    </article>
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
  return (
    <div className="sess-artifact-canvas">
      <img src={url} alt={name} />
    </div>
  );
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
  return (
    <div className="sess-artifact-frame">
      <iframe title={`PDF 预览：${name}`} src={url} />
    </div>
  );
}

function DocumentPreview({
  documentId,
  name,
  kind,
  onClose
}: {
  documentId: string;
  name: string;
  kind: ArtifactKind;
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
    <div className="sess-artifact-placeholder" data-tone="document">
      <span className="sess-artifact-glyph">
        <ArtifactIcon kind={kind} size={28} />
      </span>
      <strong>{name}</strong>
      <span>{artifactTypeLabel(kind)}在文档区中预览和编辑。</span>
      <button
        type="button"
        className="sess-artifact-primary"
        onClick={() => openOfficePreview({ documentId, name })}
      >
        在文档区打开
      </button>
    </div>
  );
}

export function ArtifactPreview({
  sessionId,
  resourceId,
  versionRef,
  description,
  mode,
  historical = false,
  onClose
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  description: SessionResourceDescription;
  mode: 'preview' | 'source';
  historical?: boolean;
  onClose: () => void;
}): JSX.Element {
  const name = description.name || '文件';
  const kind = artifactKind(description.name, description.mediaType);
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
      <p className="sess-artifact-placeholder">
        历史 Office 产物请下载查看；文档区显示的是当前文档。
      </p>
    );
  if (!historical && description.documentId && ['pdf', 'word', 'sheet', 'slides'].includes(kind))
    return (
      <DocumentPreview
        documentId={description.documentId}
        name={name}
        kind={kind}
        onClose={onClose}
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
      <strong>{name}</strong>
      <span>这种文件暂时无法在页面中预览，可以下载后查看。</span>
    </div>
  );
}
