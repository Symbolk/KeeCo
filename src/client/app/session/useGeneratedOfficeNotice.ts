import { useSessionApi } from './SessionAccess';
import { useEffect, useRef } from 'react';
import type { PreviewFile } from '@keeco/plugins/builtin/office/client/OfficePreview';
import { artifactKind } from '../../shared/domain/artifactPayload';

import type { SessionViewState } from './sessionReducer';
import type { SessionItemView } from './types';

/** Newly produced Office resources announce themselves without opening a tab. */
export function useGeneratedOfficeNotice({
  sessionId,
  scope,
  state,
  artifacts,
  isCurrent,
  onGenerated
}: {
  sessionId?: string;
  scope: string;
  state: SessionViewState;
  artifacts: SessionItemView[];
  isCurrent: () => boolean;
  onGenerated: (file: PreviewFile) => void;
}) {
  const { describeSessionResource } = useSessionApi();

  const visit = useRef<{ scope: string; head: number; seen: Set<string> } | undefined>(undefined);
  const latest = useRef({ scope, state, onGenerated });
  latest.current = { scope, state, onGenerated };
  useEffect(() => {
    if (visit.current?.scope !== scope) visit.current = undefined;
    if (!sessionId || state.session?.id !== sessionId || state.status !== 'ready') return;
    if (state.connection === 'revoked') return;
    // The initial event head also covers older items fetched later by pagination.
    const baseline = (visit.current ??= { scope, head: state.eventHead, seen: new Set() });
    for (const item of artifacts) {
      const payload = item.payload as {
        resourceId?: string;
        versionRef?: string;
        firstSeq?: string;
      } | null;
      if (!payload?.resourceId || !payload.versionRef || baseline.seen.has(payload.resourceId))
        continue;
      baseline.seen.add(payload.resourceId);
      const firstSeq = Number(payload.firstSeq);
      if (!Number.isSafeInteger(firstSeq) || firstSeq <= baseline.head) continue;
      void describeSessionResource(sessionId, payload.resourceId, payload.versionRef)
        .then((description) => {
          if (
            !isCurrent() ||
            latest.current.scope !== scope ||
            latest.current.state.connection === 'revoked' ||
            !description.documentId ||
            !['word', 'sheet', 'slides'].includes(
              artifactKind(description.name, description.mediaType)
            )
          )
            return;
          latest.current.onGenerated({
            documentId: description.documentId,
            name: description.name || 'Office 文档'
          });
        })
        .catch(() => {
          // A failed automatic preview leaves the timeline's manual open available.
        });
    }
  }, [sessionId, scope, state, artifacts, isCurrent]);
}
