/**
 * T8 统一附件组件: the ONE upload/restore state machine shared by the
 * ordinary session composer and the agent debug conversation. Uploads settle
 * through the real agent attachment endpoint before submission; parsing may
 * outlive a reload, so restore re-fetches the real views (never
 * reconstructed ones) and stored refs are only rewritten after the restore
 * settled — an empty pre-restore draft must not delete a stored upload.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAgentAttachment, uploadAgentAttachment } from '@tlaic/shared/api';
import type { AgentInputComposerAttachment } from '@tlaic/shared/ui';
import type { SessionAttachmentRef } from './types';
import type { SessionDraftScope } from './sessionDraft';

let localSequence = 0;

export interface UseSessionAttachmentsInput {
  scope: SessionDraftScope;
  userId?: string;
  /** Restore restarts whenever this key changes (the caller's operation scope). */
  scopeKey: string | number;
  /** Refs to restore, read at restore time (recovery draft beats the stored draft). */
  restoreRefs?: () => SessionAttachmentRef[];
}

export interface UseSessionAttachmentsResult {
  attachments: AgentInputComposerAttachment[];
  handleFiles: (files: File[]) => Promise<void>;
  removeAttachment: (localId: string) => void;
  /** Ready-only refs — the submit payload. */
  submitRefs: SessionAttachmentRef[];
  /** Every uploaded ref regardless of parse state — persistence payload. */
  uploadedRefs: SessionAttachmentRef[];
  /** True once every restored ref re-fetched (or failed honestly). */
  restoreSettled: boolean;
  /** Drop the listed attachments (post-submit cleanup of what was sent). */
  removeMany: (localIds: readonly string[]) => void;
  /** Drop everything (post-submit reset). */
  clear: () => void;
}

export function useSessionAttachments(
  input: UseSessionAttachmentsInput
): UseSessionAttachmentsResult {
  const { scope, userId, scopeKey } = input;
  const [attachments, setAttachments] = useState<AgentInputComposerAttachment[]>([]);
  const [restoreSettled, setRestoreSettled] = useState(false);
  // Race guard: a scope switch invalidates in-flight uploads and restores.
  const activeScope = useRef(scopeKey);
  activeScope.current = scopeKey;
  // Latest-ref pattern: the restore effect re-runs on scope changes only,
  // exactly like the composer's original effect — it reads whichever refs
  // the caller would resolve at that moment (recovery draft beats stored).
  const restoreRefsRef = useRef(input.restoreRefs);
  restoreRefsRef.current = input.restoreRefs;

  const handleFiles = useCallback(async (files: File[]) => {
    const uploadScope = activeScope.current;
    for (const file of files) {
      if (activeScope.current !== uploadScope) return;
      localSequence += 1;
      const localId = `sess-attachment-${localSequence}`;
      setAttachments((current) => [
        ...current,
        {
          localId,
          name: file.name,
          mediaType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          state: 'uploading'
        }
      ]);
      try {
        const uploaded = await uploadAgentAttachment(file);
        if (activeScope.current !== uploadScope) return;
        // Persist the server-issued identity as soon as upload succeeds.
        // Parsing may outlive a reload; pending files still cannot be sent.
        setAttachments((current) =>
          current.map((item) => (item.localId === localId ? { ...item, attachment: uploaded } : item))
        );
        let view = uploaded;
        // Text parsing may still be running — settle before enabling send.
        for (let attempt = 0; view.status === 'pending' && attempt < 12; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          view = await getAgentAttachment(uploaded.id);
        }
        if (activeScope.current !== uploadScope) return;
        setAttachments((current) =>
          current.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  state: view.status === 'ready' ? 'ready' : 'error',
                  attachment: view,
                  error:
                    view.status === 'ready'
                      ? undefined
                      : view.status === 'failed'
                        ? '附件解析失败'
                        : '附件尚未解析完成，请稍后重试'
                }
              : item
          )
        );
      } catch {
        if (activeScope.current !== uploadScope) return;
        setAttachments((current) =>
          current.map((item) =>
            item.localId === localId ? { ...item, state: 'error', error: '上传失败' } : item
          )
        );
      }
    }
  }, []);

  const removeAttachment = useCallback((localId: string) => {
    setAttachments((current) => current.filter((item) => item.localId !== localId));
  }, []);

  const removeMany = useCallback((localIds: readonly string[]) => {
    if (!localIds.length) return;
    const sent = new Set(localIds);
    setAttachments((current) => current.filter((item) => !sent.has(item.localId)));
  }, []);

  const clear = useCallback(() => setAttachments([]), []);

  const submitRefs = useMemo(
    (): SessionAttachmentRef[] =>
      attachments
        .filter(
          (item) => item.state === 'ready' && item.attachment && item.attachment.status !== 'failed'
        )
        .map((item) => ({
          fileId: item.attachment!.id,
          name: item.attachment!.name,
          mimeType: item.attachment!.mediaType,
          sizeBytes: item.attachment!.sizeBytes
        })),
    [attachments]
  );

  const uploadedRefs = useMemo(
    (): SessionAttachmentRef[] =>
      attachments.flatMap((item) =>
        item.attachment
          ? [
              {
                fileId: item.attachment.id,
                name: item.attachment.name,
                mimeType: item.attachment.mediaType,
                sizeBytes: item.attachment.sizeBytes
              }
            ]
          : []
      ),
    [attachments]
  );

  useEffect(() => {
    const restoreScope = scopeKey;
    setRestoreSettled(false);
    const refs = restoreRefsRef.current?.() ?? [];
    if (!refs.length) {
      // Scope switch into an empty draft: reset the list so the previous
      // scope's attachments never bleed into the new one. The hook owns this
      // reset — callers no longer clear it themselves (their effects run
      // after this one, so a caller-side clear would wipe a finished restore).
      setAttachments((current) => (current.length ? [] : current));
      setRestoreSettled(true);
      return;
    }
    const placeholders = refs.map((ref) => {
      localSequence += 1;
      return {
        localId: `sess-attachment-${localSequence}`,
        name: ref.name,
        mediaType: ref.mimeType,
        sizeBytes: ref.sizeBytes,
        state: 'uploading' as const
      };
    });
    setAttachments(placeholders);
    void (async () => {
      for (let index = 0; index < refs.length; index += 1) {
        const ref = refs[index]!;
        const placeholder = placeholders[index]!;
        try {
          let view = await getAgentAttachment(ref.fileId);
          for (let attempt = 0; view.status === 'pending' && attempt < 12; attempt += 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 1500));
            view = await getAgentAttachment(ref.fileId);
          }
          if (activeScope.current !== restoreScope) return;
          setAttachments((current) =>
            current.map((item) =>
              item.localId === placeholder.localId
                ? {
                    ...item,
                    state: view.status === 'ready' ? 'ready' : 'error',
                    attachment: view,
                    name: view.name,
                    mediaType: view.mediaType,
                    sizeBytes: view.sizeBytes,
                    error:
                      view.status === 'ready' ? undefined : '附件尚未解析完成，恢复后请重试发送'
                  }
                : item
            )
          );
        } catch {
          if (activeScope.current !== restoreScope) return;
          setAttachments((current) =>
            current.map((item) =>
              item.localId === placeholder.localId
                ? { ...item, state: 'error', error: '附件恢复失败' }
                : item
            )
          );
        }
      }
      // Every stored ref was re-fetched (or failed honestly): the draft is
      // authoritative again and later changes may persist.
      if (activeScope.current === restoreScope) setRestoreSettled(true);
    })();
  }, [scope, userId, scopeKey]);

  return {
    attachments,
    handleFiles,
    removeAttachment,
    removeMany,
    submitRefs,
    uploadedRefs,
    restoreSettled,
    clear
  };
}
