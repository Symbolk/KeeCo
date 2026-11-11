import { useSessionApi } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@keeco/components/basic';
import {
  FileText,
  FileSpreadsheet,
  Presentation,
  FileImage,
  FileType,
  ArrowUpRight
} from 'lucide-react';
import {
  artifactKind,
  artifactTypeLabel,
  isOlderArtifactVersion
} from '../../shared/domain/artifactPayload';
import type { SessionResourceDescription } from './sessionApi';
import type { SessionItemView } from './types';

export interface StartArtifact {
  sessionId: string;
  resourceId: string;
  versionRef: string;
}

/** Conversation results, not a file system: one entry per resource, latest known revision first. */
export function SessionStartArtifacts({
  artifacts,
  onOpen
}: {
  artifacts: SessionItemView[];
  onOpen: (
    artifact: StartArtifact,
    description: SessionResourceDescription
  ) => boolean | Promise<boolean>;
}) {
  useInterfaceLanguage();
  const [limit, setLimit] = useState(8);
  const files = useMemo(() => {
    const latest = new Map<string, StartArtifact>();
    for (const item of artifacts) {
      const payload = item.payload as { resourceId?: unknown; versionRef?: unknown } | null;
      if (typeof payload?.resourceId !== 'string' || typeof payload.versionRef !== 'string')
        continue;
      if (!payload.resourceId || !payload.versionRef) continue;
      const key = `${item.sessionId}:${payload.resourceId}`;
      if (isOlderArtifactVersion(payload.versionRef, latest.get(key)?.versionRef)) continue;
      latest.delete(key);
      latest.set(key, {
        sessionId: item.sessionId,
        resourceId: payload.resourceId,
        versionRef: payload.versionRef
      });
    }
    return [...latest.values()].reverse();
  }, [artifacts]);
  const [opening, setOpening] = useState<string>();
  const openingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [error, setError] = useState('');
  const open = async (artifact: StartArtifact, description: SessionResourceDescription) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(`${artifact.sessionId}:${artifact.resourceId}`);
    setError('');
    try {
      if (!(await onOpen(artifact, description)) && mounted.current)
        setError(interfaceCopy('未能打开这份产物，请重试。'));
    } catch {
      if (mounted.current) setError(interfaceCopy('未能打开这份产物，请检查访问权限后重试。'));
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpening(undefined);
    }
  };
  return (
    <section className="sess-start-artifacts" aria-label={interfaceCopy('本次对话的产物')}>
      <header>
        <h2>{interfaceCopy('产物')}</h2>
        <span>{files.length}</span>
      </header>
      {!files.length ? (
        <div className="sess-start-empty">
          <FileText size={28} aria-hidden />
          <p>{interfaceCopy('本次对话还没有产物')}</p>
          <span>{interfaceCopy('打开一份文档，或在左侧让 AI 创建。')}</span>
        </div>
      ) : (
        <ul className="sess-start-artifact-grid">
          {files.slice(0, limit).map((artifact) => (
            <ArtifactCard
              key={`${artifact.sessionId}:${artifact.resourceId}:${artifact.versionRef}`}
              artifact={artifact}
              disabled={Boolean(opening)}
              opening={opening === `${artifact.sessionId}:${artifact.resourceId}`}
              onOpen={(description) => void open(artifact, description)}
            />
          ))}
        </ul>
      )}
      {error ? (
        <p role="alert" className="sess-start-error">
          {error}
        </p>
      ) : null}
      {files.length > limit ? (
        <Button type="text" onClick={() => setLimit((value) => value + 8)}>
          {interfaceCopy('显示更多产物')}
        </Button>
      ) : null}
    </section>
  );
}

function ArtifactCard({
  artifact,
  disabled,
  opening,
  onOpen
}: {
  artifact: StartArtifact;
  disabled: boolean;
  opening: boolean;
  onOpen: (description: SessionResourceDescription) => void;
}) {
  const { describeSessionResource } = useSessionApi();

  useInterfaceLanguage();
  const [description, setDescription] = useState<SessionResourceDescription>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void describeSessionResource(artifact.sessionId, artifact.resourceId, artifact.versionRef)
      .then((value) => {
        if (active) setDescription(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [artifact.sessionId, artifact.resourceId, artifact.versionRef, retry]);
  const kind = artifactKind(description?.name, description?.mediaType);
  const Icon =
    kind === 'word'
      ? FileText
      : kind === 'sheet'
        ? FileSpreadsheet
        : kind === 'slides'
          ? Presentation
          : kind === 'pdf'
            ? FileType
            : kind === 'image' || kind === 'svg'
              ? FileImage
              : FileText;
  const name = description?.name || interfaceCopy('未命名产物');
  return (
    <li>
      {failed ? (
        <div className="sess-start-artifact-error" role="alert">
          <span>{interfaceCopy('产物信息无法读取')}</span>
          <Button type="text" onClick={() => setRetry((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
        </div>
      ) : (
        <Button
          type="text"
          className="sess-start-artifact"
          disabled={disabled || !description}
          aria-label={
            description
              ? interfaceCopy('打开产物 {{v0}}', { v0: name })
              : interfaceCopy('正在读取产物')
          }
          title={description ? name : undefined}
          onClick={() => description && onOpen(description)}
        >
          <span className="sess-start-artifact-icon" data-kind={kind}>
            <Icon size={23} aria-hidden />
          </span>
          <span className="sess-start-artifact-copy">
            <strong>{description ? name : interfaceCopy('正在读取产物…')}</strong>
            <small>
              {opening
                ? interfaceCopy('正在打开…')
                : description
                  ? artifactTypeLabel(kind)
                  : interfaceCopy('请稍候')}
            </small>
          </span>
          <ArrowUpRight size={14} className="sess-start-artifact-open" aria-hidden />
        </Button>
      )}
    </li>
  );
}
