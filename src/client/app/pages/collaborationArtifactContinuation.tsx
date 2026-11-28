import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Check, ChevronRight, GitCompare, PencilLine } from 'lucide-react';
import './collaborationArtifactContinuation.css';

/** One version step of a document artifact's continuation chain. */
export interface ArtifactVersionStep {
  version: number;
  committedAt?: string;
  sourceMatterId?: string;
  sourceMatterTitle?: string;
  current: boolean;
}

/**
 * Artifact continuation header: the same document identity across versions.
 * Continuation always targets the current version; a stale base version is a
 * conflict the user resolves by comparing and choosing — never a silent
 * last-write-wins. Authorization-needing edits surface through the existing
 * body approval cards, not here.
 */
export function CollaborationArtifactContinuation({
  documentId,
  documentName,
  versions,
  baseVersion,
  onCompare,
  onContinueEdit
}: {
  documentId: string;
  documentName: string;
  versions: ArtifactVersionStep[];
  /** The version a pending edit was based on; undefined when none pending. */
  baseVersion?: number;
  onCompare?: (from: number, to: number) => void;
  onContinueEdit?: (version: number) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const current = versions.find((step) => step.current) ?? versions.at(-1);
  if (!current) return null;
  const stale = baseVersion !== undefined && baseVersion < current.version;
  return (
    <section className="artifact-continuation" aria-label={interfaceCopy('成果延续')}>
      <header>
        <div>
          <strong>{documentName}</strong>
          <small>
            {documentId}
            {interfaceCopy(' · 当前 v')}
            {current.version}
            {current.sourceMatterTitle
              ? interfaceCopy(' · 来自事项「{{v0}}」', { v0: current.sourceMatterTitle })
              : ''}
          </small>
        </div>
        {onContinueEdit ? (
          <ControlButton
            variant="outlined"
            htmlType="button"
            className="artifact-continuation-edit"
            onClick={() => onContinueEdit(current.version)}
          >
            <PencilLine size={14} aria-hidden />
            {interfaceCopy('继续编辑')}
          </ControlButton>
        ) : null}
      </header>
      {stale ? (
        <StatusNotice as="p" tone="error" className="artifact-continuation-conflict" role="alert">
          {interfaceCopy('你的修改基于 v')}
          {baseVersion}
          {interfaceCopy('，文档已更新到 v')}
          {current.version}
          {interfaceCopy('。请先比较两个版本，选择保留的具体内容；不会自动覆盖。')}
        </StatusNotice>
      ) : null}
      {versions.length > 1 && onCompare ? (
        <ControlButton
          htmlType="button"
          className="artifact-continuation-compare"
          onClick={() =>
            onCompare(Math.max(baseVersion ?? current.version - 1, 1), current.version)
          }
        >
          <GitCompare size={14} aria-hidden />
          {interfaceCopy('比较版本')}
          <ChevronRight size={13} aria-hidden />
        </ControlButton>
      ) : null}
      <ol className="artifact-continuation-versions" aria-label={interfaceCopy('版本历史')}>
        {versions.map((step) => (
          <li key={step.version} data-current={step.current}>
            <span className="artifact-continuation-version">v{step.version}</span>
            {step.sourceMatterTitle ? (
              <span className="artifact-continuation-source">{step.sourceMatterTitle}</span>
            ) : null}
            {step.current ? (
              <span className="artifact-continuation-current">
                <Check size={11} aria-hidden />
                {interfaceCopy('当前')}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
