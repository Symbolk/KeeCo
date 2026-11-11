import { useSessionApi } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button as TextButton } from '@keeco/components/basic';
import type { OfficeDocument } from '@keeco/shared/api/types/office';
import { useOfficePreview } from '@keeco/plugins/builtin/office/client/OfficePreview';
import type { SessionResourceDescription } from './sessionApi';
import type { ReadOfficeSnapshot as ReadSnapshot } from '@keeco/shared/api/office-snapshot';
import { OfficeSnapshotContent } from '@keeco/plugins/builtin/office/client/OfficeSnapshotContent';
export { OfficeSnapshotContent } from '@keeco/plugins/builtin/office/client/OfficeSnapshotContent';
export type { ReadOfficeSnapshot as ReadSnapshot } from '@keeco/shared/api/office-snapshot';
import '@keeco/plugins/builtin/office/client/OfficeSnapshotPreview.css';

/** A pinned read model; no editable session, import, save, or mutation callback. */
export function OfficeSnapshotPreview({
  sessionId,
  resourceId,
  versionRef,
  description,
  pdf
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  description: SessionResourceDescription;
  pdf?: ReactNode;
}) {
  const { readSessionOfficeSnapshot } = useSessionApi();

  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { openOfficePreview, officeWorkspaceAvailable } = useOfficePreview();
  const [state, setState] = useState<{ key: string; view?: OfficeDocument; error?: string }>();
  const [openError, setOpenError] = useState('');
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([
    sessionId,
    resourceId,
    versionRef,
    description.documentVersion,
    description.digest,
    retry
  ]);
  const read = useCallback<ReadSnapshot>(
    async (operation, target, signal) => {
      const view = await readSessionOfficeSnapshot(
        sessionId,
        resourceId,
        versionRef,
        operation,
        target,
        signal
      );
      if (
        view.documentId !== description.documentId ||
        view.version !== description.documentVersion ||
        `sha256:${view.digest}` !== description.digest
      )
        throw new Error('snapshot_revision_mismatch');
      return view;
    },
    [key]
  );
  useEffect(() => {
    if (pdf) return;
    const controller = new AbortController();
    void read('inspect', undefined, controller.signal)
      .then((view) => {
        if (!controller.signal.aborted) setState({ key, view });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ key, error: '暂时无法读取这份快照，请重试或下载原件。' });
      });
    return () => controller.abort();
  }, [key, read, Boolean(pdf)]);
  const current = state?.key === key ? state : undefined;
  const view = current?.view;
  return (
    <section
      className="office-snapshot"
      aria-label={interfaceCopy('文档快照 {{v0}}', { v0: versionRef })}
    >
      <header>
        <span>
          {interfaceCopy('文档快照 · v')}
          {description.documentVersion}
          {interfaceCopy(' · 只读')}
        </span>
        {officeWorkspaceAvailable && description.documentId ? (
          <TextButton
            type="text"
            onClick={async () => {
              setOpenError('');
              if (
                (await openOfficePreview({
                  documentId: description.documentId!,
                  name: description.name || '文档'
                })) === false
              )
                setOpenError('当前文档暂时无法打开。');
            }}
          >
            {interfaceCopy('打开当前文档')}
          </TextButton>
        ) : null}
      </header>
      {openError ? <p role="alert">{openError}</p> : null}
      {pdf ??
        (current?.error ? (
          <div role="alert">
            <p>{current.error}</p>
            <TextButton type="text" onClick={() => setRetry((value) => value + 1)}>
              {interfaceCopy('重试读取快照')}
            </TextButton>
          </div>
        ) : !view ? (
          <p role="status">{interfaceCopy('正在读取这份快照…')}</p>
        ) : (
          <OfficeSnapshotContent view={view} read={read} />
        ))}
    </section>
  );
}
