import { useCallback, type ReactNode } from 'react';
import type { ResourceDescription } from '@keeco/client-ui';
import type { ReadOfficeSnapshot } from '@keeco/client-ui/office';
import { ApplicationSlot } from '../plugins/runtime';
import { useSessionApi } from './SessionAccess';
import { artifactKind } from '@keeco/shared/domain/artifactPayload';

/** Owns the pinned resource binding and its authorized read capabilities. */
export function ResourceViewer({
  sessionId,
  resourceId,
  versionRef,
  description,
  mode = 'preview',
  fallback = null
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  description: ResourceDescription;
  mode?: 'preview' | 'source';
  fallback?: ReactNode;
}) {
  const { readSessionOfficeSnapshot } = useSessionApi();
  const readOfficeSnapshot = useCallback<ReadOfficeSnapshot>(
    async (operation, target, signal) => {
      signal?.throwIfAborted();
      const view = await readSessionOfficeSnapshot(
        sessionId,
        resourceId,
        versionRef,
        operation,
        target,
        signal
      );
      signal?.throwIfAborted();
      if (
        view.documentId !== description.documentId ||
        view.version !== description.documentVersion ||
        `sha256:${view.digest}` !== description.digest
      )
        throw new Error('snapshot_revision_mismatch');
      return view;
    },
    [
      sessionId,
      resourceId,
      versionRef,
      description.documentId,
      description.documentVersion,
      description.digest,
      readSessionOfficeSnapshot
    ]
  );
  return (
    <ApplicationSlot
      name="resource.viewer"
      key={JSON.stringify([sessionId, resourceId, versionRef, description.digest])}
      entryKey={artifactKind(description.name, description.mediaType)}
      owner={{
        sessionId,
        resourceId,
        versionRef,
        description,
        mode,
        readOnly: true,
        fallback,
        readOfficeSnapshot
      }}
      fallback={fallback}
    />
  );
}
