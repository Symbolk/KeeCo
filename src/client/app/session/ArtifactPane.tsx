/**
 * 统一 Session — ArtifactPane: the session's files, preview first (US10;
 * UX §6.3). Within one conversation a file is shown as its latest result
 * only; earlier revisions stay in the record but are not offered as choices.
 * Downloads go through the delivery-manifest content route — real bytes with
 * the pinned digest.
 */

import type { JSX } from 'react';

import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Eye,
  MessageSquarePlus,
  PanelLeftOpen,
  X
} from 'lucide-react';
import { useOfficePreview } from '../../shared/agent/OfficePreview';
import {
  artifactKind,
  artifactTypeLabel,
  formatByteSize,
  type ArtifactKind
} from './artifactPayload';
import {
  ArtifactIcon,
  ArtifactPreview,
  artifactHasSource,
  useResourceDescription
} from './ArtifactPreview';
import type { SessionItemView } from './types';
import { downloadSessionResource } from './sessionApi';

export interface ArtifactReference {
  resourceId: string;
  versionRef: string;
}

interface ArtifactPaneProps {
  artifacts: SessionItemView[];
  /** Opens one file, e.g. from a file card in the timeline. */
  focus?: { resourceId: string; key: number };
  onReference?: (reference: ArtifactReference) => void;
  onClose?: () => void;
}

/** These open in the document workspace from the preview itself. */
const OFFICE_KINDS: ArtifactKind[] = ['pdf', 'word', 'sheet', 'slides'];

interface ArtifactRow {
  item: SessionItemView;
  payload: { resourceId?: string; versionRef?: string; digest?: string; state?: string };
}

function ArtifactListRow({ row, onOpen }: { row: ArtifactRow; onOpen: () => void }) {
  const { description } = useResourceDescription(
    row.item.sessionId,
    row.payload.resourceId,
    row.payload.versionRef
  );
  const kind = artifactKind(description?.name, description?.mediaType);
  const name = description?.name || '文件';
  const meta = [
    description ? artifactTypeLabel(kind) : undefined,
    description ? formatByteSize(description.contentLength) : undefined,
    row.payload.state === 'stale' ? '待复核' : undefined
  ].filter(Boolean);
  return (
    <button type="button" className="sess-artifact-row" onClick={onOpen}>
      <span className="sess-artifact-glyph" data-kind={kind}>
        <ArtifactIcon kind={kind} />
      </span>
      <span className="sess-artifact-row-text">
        <span className="sess-artifact-row-name">{name}</span>
        {meta.length ? <span className="sess-artifact-row-meta">{meta.join(' · ')}</span> : null}
      </span>
      <ChevronRight size={16} className="sess-artifact-row-chevron" aria-hidden />
    </button>
  );
}

function ArtifactDetail({
  row,
  onBack,
  onReference,
  onClose
}: {
  row: ArtifactRow;
  onBack?: () => void;
  onReference?: ArtifactPaneProps['onReference'];
  onClose?: () => void;
}) {
  const { resourceId, versionRef } = row.payload;
  const sessionId = row.item.sessionId;
  const { description, failed } = useResourceDescription(sessionId, resourceId, versionRef);
  const { openOfficePreview, officeWorkspaceAvailable } = useOfficePreview();
  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  // The header keeps the last known name while a newer result loads.
  const [known, setKnown] = useState(description);
  if (description && description !== known) setKnown(description);
  const heading = description ?? (failed ? undefined : known);
  const kind = artifactKind(heading?.name, heading?.mediaType);
  const name = heading?.name || '文件';
  const meta = [
    heading ? artifactTypeLabel(kind) : undefined,
    heading ? formatByteSize(heading.contentLength) : undefined,
    row.payload.state === 'stale' ? '待复核' : undefined
  ].filter(Boolean);
  return (
    <section className="sess-artifact-detail" aria-label={name}>
      <header className="sess-artifact-detail-head">
        {onBack ? (
          <button
            type="button"
            className="sess-icon-button"
            aria-label="返回产物列表"
            onClick={onBack}
          >
            <ChevronLeft size={17} />
          </button>
        ) : null}
        <div className="sess-artifact-title">
          <h3 title={[name, ...meta].join(' · ')}>{name}</h3>
        </div>
        <div className="sess-artifact-actions" role="group" aria-label="文件工具栏">
          {description && artifactHasSource(kind) ? (
            <>
              <button
                type="button"
                className="sess-icon-button"
                aria-label="预览"
                title="预览"
                aria-pressed={mode === 'preview'}
                onClick={() => setMode('preview')}
              >
                <Eye size={16} />
              </button>
              <button
                type="button"
                className="sess-icon-button"
                aria-label="代码"
                title="代码"
                aria-pressed={mode === 'source'}
                onClick={() => setMode('source')}
              >
                <Code2 size={16} />
              </button>
            </>
          ) : null}
          {onReference && resourceId && versionRef ? (
            <button
              type="button"
              className="sess-icon-button"
              aria-label="继续修改"
              title="引用这份产物继续修改"
              onClick={() => onReference({ resourceId, versionRef })}
            >
              <MessageSquarePlus size={16} />
            </button>
          ) : null}
          {description?.documentId && officeWorkspaceAvailable && !OFFICE_KINDS.includes(kind) ? (
            <button
              type="button"
              className="sess-icon-button"
              aria-label="在文档区打开"
              title="在文档区打开"
              onClick={() => openOfficePreview({ documentId: description.documentId!, name })}
            >
              <PanelLeftOpen size={16} />
            </button>
          ) : null}
          {resourceId && versionRef ? (
            <button
              type="button"
              className="sess-icon-button"
              aria-label="下载"
              title="下载"
              disabled={downloading}
              onClick={() => {
                setDownloading(true);
                setError('');
                void downloadSessionResource(sessionId, resourceId, versionRef)
                  .catch(() => setError('下载失败，请检查资源权限后重试。'))
                  .finally(() => setDownloading(false));
              }}
            >
              <Download size={16} />
            </button>
          ) : null}
          {onClose ? <ArtifactCloseButton onClose={onClose} /> : null}
        </div>
      </header>
      {error ? (
        <p role="alert" className="sess-artifact-inline-error">
          {error}
        </p>
      ) : null}
      <div className="sess-artifact-stage">
        {failed ? (
          <p role="alert" className="sess-artifact-placeholder" data-tone="error">
            无法读取这份产物，请检查资源权限后重试。
          </p>
        ) : !description || !resourceId || !versionRef ? (
          <p role="status" className="sess-artifact-placeholder">
            正在读取…
          </p>
        ) : (
          <ArtifactPreview
            key={row.item.itemId}
            sessionId={sessionId}
            resourceId={resourceId}
            versionRef={versionRef}
            description={description}
            mode={artifactHasSource(kind) ? mode : 'preview'}
            onClose={onBack ?? (() => undefined)}
          />
        )}
      </div>
    </section>
  );
}

function ArtifactCloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      className="sess-icon-button"
      aria-label="关闭面板"
      title="关闭面板"
      onClick={onClose}
    >
      <X size={17} />
    </button>
  );
}

export default function ArtifactPane({
  artifacts,
  focus,
  onReference,
  onClose
}: ArtifactPaneProps): JSX.Element | null {
  const [openResource, setOpenResource] = useState<string | null>(null);
  // One entry per file, holding its latest result.
  const files = useMemo(() => {
    const latest = new Map<string, ArtifactRow>();
    for (const item of artifacts) {
      const payload = (
        item.payload && typeof item.payload === 'object' ? item.payload : {}
      ) as ArtifactRow['payload'];
      const key = payload.resourceId ?? item.itemId;
      latest.delete(key);
      latest.set(key, { item, payload });
    }
    return [...latest.entries()];
  }, [artifacts]);
  useEffect(() => {
    if (focus && files.some(([key]) => key === focus.resourceId)) setOpenResource(focus.resourceId);
    // Only an explicit open request changes the open file.
  }, [focus?.key]);
  const active = files.length === 1 ? files[0]![0] : openResource;
  const activeRow = active ? files.find(([key]) => key === active)?.[1] : undefined;
  if (active && activeRow)
    return (
      <ArtifactDetail
        key={active}
        row={activeRow}
        onBack={files.length > 1 ? () => setOpenResource(null) : undefined}
        onReference={onReference}
        onClose={onClose}
      />
    );
  return (
    <section className="sess-artifacts" aria-label="产物列表">
      <header className="sess-artifact-detail-head">
        <div className="sess-artifact-title">
          <h3>文件</h3>
        </div>
        {onClose ? <ArtifactCloseButton onClose={onClose} /> : null}
      </header>
      {files.length === 0 ? <p className="sess-artifact-placeholder">当前还没有产物</p> : null}
      <ul className="sess-artifact-list">
        {files.map(([resourceId, row]) => (
          <li key={resourceId}>
            <ArtifactListRow row={row} onOpen={() => setOpenResource(resourceId)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
