import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PdfContent } from './pdf/PdfContent';
import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { artifactImageType, artifactKind } from '../../../shared/domain/artifactPayload';
import { HtmlArtifactFrame } from './HtmlArtifactPreview';
import { FileAudioPlayer, FileVideoPlayer } from './FilePlayback';
import './FileVisualPreview.css';

export function filePreviewKind(name: string, mediaType = '') {
  if (mediaType.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(name)) return 'audio';
  if (mediaType.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(name)) return 'video';
  if (/\.(csv|tsv)$/i.test(name)) return 'table';
  return artifactKind(name, mediaType);
}

export function FileVisualPreview({
  name,
  mediaType,
  sizeBytes,
  loadBlob,
  onFailure
}: {
  name: string;
  mediaType: string;
  sizeBytes?: number | undefined;
  loadBlob: (signal: AbortSignal) => Promise<Blob>;
  onFailure: (message: string) => void;
}) {
  useInterfaceLanguage();
  const kind = filePreviewKind(name, mediaType);
  const [content, setContent] = useState<{ url?: string; text?: string; bytes?: Uint8Array }>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setContent(undefined);
    const textual = ['html', 'markdown', 'text', 'table'].includes(kind);
    const max = (textual ? 4 : kind === 'video' || kind === 'audio' ? 100 : 30) * 1024 * 1024;
    if (kind === 'other' || ['word', 'sheet', 'slides'].includes(kind)) {
      onFailure(interfaceCopy('此文件格式目前无法渲染。'));
      return;
    }
    if (typeof sizeBytes === 'number' && sizeBytes > max) {
      onFailure(interfaceCopy('文件超过当前预览大小限制，无法渲染。'));
      return;
    }
    void loadBlob(controller.signal)
      .then(async (blob) => {
        if (controller.signal.aborted) return;
        if (blob.size > max) throw new Error(interfaceCopy('文件超过当前预览大小限制，无法渲染。'));
        if (textual) {
          const text = await blob.text();
          if (!controller.signal.aborted) setContent({ text });
        } else if (kind === 'pdf') {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (!controller.signal.aborted) setContent({ bytes });
        } else {
          const type =
            kind === 'image' || kind === 'svg' ? artifactImageType(name, mediaType) : mediaType;
          url = URL.createObjectURL(new Blob([blob], { type }));
          setContent({ url });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          onFailure(
            error &&
              typeof error === 'object' &&
              'status' in error &&
              [401, 403].includes(Number(error.status))
              ? interfaceCopy('访问权限已撤销或尚未授予。')
              : error instanceof Error
                ? error.message
                : interfaceCopy('文件读取失败，无法渲染。')
          );
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [kind, name, mediaType, sizeBytes, loadBlob, onFailure]);
  if (!content)
    return (
      <StatusNotice as="p" tone="loading" role="status">
        {interfaceCopy('正在渲染文件…')}
      </StatusNotice>
    );
  if (kind === 'html')
    return <HtmlArtifactFrame source={content.text ?? ''} name={name} onFailure={onFailure} />;
  if (['image', 'svg', 'pdf', 'audio', 'video'].includes(kind))
    return (
      <FileMediaPreview
        name={name}
        kind={kind}
        url={content.url}
        bytes={content.bytes}
        onFailure={onFailure}
      />
    );
  return <FileTextPreview name={name} kind={kind} text={content.text ?? ''} />;
}

export function FileMediaPreview({
  name,
  kind,
  url,
  poster,
  autoPlay,
  bytes,
  onFailure = () => {}
}: {
  name: string;
  kind: string;
  url?: string;
  poster?: string | undefined;
  autoPlay?: boolean | undefined;
  bytes?: Uint8Array;
  onFailure?: (message: string) => void;
}) {
  useInterfaceLanguage();
  if (kind === 'image' || kind === 'svg')
    return (
      <div className="file-visual-canvas">
        <img
          src={url}
          alt={name}
          onError={() => onFailure(interfaceCopy('图像无法渲染，文件可能损坏或格式不受支持。'))}
        />
      </div>
    );
  if (kind === 'pdf')
    return <PdfContent name={name} url={url} bytes={bytes} onFailure={onFailure} />;
  if (kind === 'audio')
    return (
      <FileAudioPlayer key={url} name={name} url={url} autoPlay={autoPlay} onFailure={onFailure} />
    );
  if (kind === 'video')
    return (
      <FileVideoPlayer
        key={url}
        name={name}
        url={url}
        poster={poster}
        autoPlay={autoPlay}
        onFailure={onFailure}
      />
    );
  return null;
}

export function FileTextPreview({
  name,
  kind,
  text,
  mode = 'preview'
}: {
  name: string;
  kind: string;
  text: string;
  mode?: 'preview' | 'source';
}) {
  useInterfaceLanguage();
  let shown = text;
  if (/\.json$/i.test(name)) {
    try {
      shown = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      /* Preserve invalid source verbatim. */
    }
  }
  if (mode === 'source' || kind === 'svg')
    return (
      <pre className="file-visual-text" aria-label={name + interfaceCopy(' 源码')}>
        {shown}
      </pre>
    );
  if (kind === 'html') return <HtmlArtifactFrame source={text} name={name} />;
  if (['markdown', 'text'].includes(kind) && !text?.trim())
    return (
      <StatusNotice as="p" tone="neutral" className="file-system-empty">
        {interfaceCopy('空白文件')}
      </StatusNotice>
    );
  if (kind === 'markdown')
    return (
      <article className="file-visual-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
          {text ?? ''}
        </ReactMarkdown>
      </article>
    );
  if (kind === 'table') {
    const rows = parseDelimitedText(text ?? '', /\.tsv$/i.test(name) ? '\t' : ',');
    return (
      <div className="file-visual-table">
        {rows.length >= 2000 && <p>{interfaceCopy('仅显示前 2000 行')}</p>}
        <table>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) =>
                  index === 0 ? <th key={column}>{cell}</th> : <td key={column}>{cell}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return <pre className="file-visual-text">{shown}</pre>;
}

/** CSV quotes and embedded newlines are data, never interpreted as formulas. */
export function parseDelimitedText(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && (char === delimiter || char === '\n' || char === '\r')) {
      row.push(cell);
      cell = '';
      if (char !== delimiter) {
        rows.push(row);
        row = [];
        if (char === '\r' && text[index + 1] === '\n') index++;
      }
    } else cell += char;
    if (rows.length >= 2000) return rows;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}
