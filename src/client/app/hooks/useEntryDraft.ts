import { useCallback, useEffect, useRef } from 'react';
import type { EntryContextOption } from '@keeco/shared/api';
import type { AgentInputComposerAttachment } from '@keeco/components/advanced';
import type { EntryMode } from '../components/EntryModeControl';

export interface EntryDraft {
  mode: EntryMode;
  text: string;
  references: EntryContextOption[];
  knowledgeIds: string[];
  attachments?: AgentInputComposerAttachment[];
}

// Persist identifiers and display metadata, never local blobs or extracted source.
// Preview/download/submission continue to use the authenticated attachment APIs.
function draftAttachments(value: unknown): AgentInputComposerAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((item): AgentInputComposerAttachment[] => {
    if (
      !item ||
      typeof item.localId !== 'string' ||
      !item.localId ||
      item.localId.length > 256 ||
      typeof item.name !== 'string' ||
      !item.name ||
      item.name.length > 512 ||
      typeof item.mediaType !== 'string' ||
      item.mediaType.length > 256 ||
      !Number.isSafeInteger(item.sizeBytes) ||
      item.sizeBytes < 0
    )
      return [];
    const metadata = {
      localId: item.localId,
      name: item.name,
      mediaType: item.mediaType,
      sizeBytes: item.sizeBytes
    };
    const attachment = item.attachment;
    if (
      item.state !== 'ready' ||
      !attachment ||
      typeof attachment.id !== 'string' ||
      !attachment.id ||
      attachment.id.length > 256
    ) {
      return [{ ...metadata, state: 'error', error: '此文件尚未上传完成，请移除后重新添加。' }];
    }
    return [
      {
        ...metadata,
        state: 'ready',
        attachment: {
          id: attachment.id,
          name: metadata.name,
          mediaType: metadata.mediaType,
          sizeBytes: metadata.sizeBytes,
          contentDigest:
            typeof attachment.contentDigest === 'string'
              ? attachment.contentDigest.slice(0, 256)
              : '',
          extractedCharacters:
            Number.isSafeInteger(attachment.extractedCharacters) &&
            attachment.extractedCharacters >= 0
              ? attachment.extractedCharacters
              : 0,
          truncated: attachment.truncated === true,
          status: 'ready',
          createdAt:
            typeof attachment.createdAt === 'string' ? attachment.createdAt.slice(0, 64) : ''
        }
      }
    ];
  });
}

export function entryDraftKey(tenantId: string, userId: string): string {
  return `entry-draft:v1:${encodeURIComponent(tenantId)}:${encodeURIComponent(userId)}`;
}

function readDraft(key: string): EntryDraft | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 256 * 1024) return;
    const value = JSON.parse(raw) as EntryDraft;
    if (
      !value ||
      !['smart', 'explicit', 'new'].includes(value.mode) ||
      typeof value.text !== 'string' ||
      value.text.length > 128 * 1024 ||
      !Array.isArray(value.references) ||
      value.references.length > 8 ||
      !Array.isArray(value.knowledgeIds) ||
      value.knowledgeIds.length > 8 ||
      value.knowledgeIds.some((id) => typeof id !== 'string' || !id || id.length > 256) ||
      value.references.some(
        (ref) =>
          !ref ||
          !['matter', 'collaboration'].includes(ref.kind) ||
          typeof ref.id !== 'string' ||
          !ref.id ||
          ref.id.length > 256 ||
          typeof ref.title !== 'string' ||
          ref.title.length > 512
      )
    )
      return;
    // Saved labels are display hints. The server rechecks every reference on use.
    return {
      mode: value.mode,
      text: value.text,
      references: value.references.map(({ kind, id, title }) => ({
        kind,
        id,
        title,
        summary: '',
        canContinue: false
      })),
      knowledgeIds: [...new Set(value.knowledgeIds)],
      ...(value.attachments ? { attachments: draftAttachments(value.attachments) } : {})
    };
  } catch {
    return;
  }
}

/** Tab-local, identity-scoped draft. Explicit navigation input wins over storage. */
export function useEntryDraft({
  scope,
  enabled,
  navigationInput,
  value,
  restore
}: {
  scope?: string;
  enabled: boolean;
  navigationInput: boolean;
  value: EntryDraft;
  restore: (value: EntryDraft) => void;
}): () => void {
  const activeScope = useRef<string | undefined>(undefined);
  const previousOwner = useRef<string | undefined>(undefined);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  useEffect(() => {
    if (!enabled || !scope) {
      activeScope.current = undefined;
      return;
    }
    if (activeScope.current !== scope) {
      const ownerChanged = previousOwner.current && previousOwner.current !== scope;
      activeScope.current = scope;
      previousOwner.current = scope;
      if (!navigationInput) {
        const saved = readDraft(scope);
        if (saved || ownerChanged) {
          restoreRef.current(
            saved ?? { mode: 'smart', text: '', references: [], knowledgeIds: [] }
          );
          return;
        }
      }
    }
    try {
      sessionStorage.setItem(
        scope,
        JSON.stringify({
          ...value,
          references: value.references.map(({ kind, id, title }) => ({ kind, id, title })),
          ...(value.attachments ? { attachments: draftAttachments(value.attachments) } : {})
        })
      );
    } catch {
      /* A storage restriction must not prevent normal composition. */
    }
  }, [scope, enabled, navigationInput, value]);
  return useCallback(() => {
    if (scope) {
      try {
        sessionStorage.removeItem(scope);
      } catch {
        /* Keep the admitted task usable. */
      }
    }
  }, [scope]);
}
