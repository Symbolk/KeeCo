import { App as AntdApp } from '@keeco/components/basic';
import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { downloadAgentAttachment, mattersApi } from '@keeco/shared/api';
import type { CollaborationMatterContextItem } from '@keeco/shared/api';
import { useOfficePreview } from '@keeco/shared/agent';
import { downloadArtifactContent, isOfficeDocumentArtifact } from './collaborationArtifactModel';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import type { VisibleCollaborator } from './collaborationSideRail';
import {
  buildCollaborationArtifacts,
  type CollaborationArtifact
} from './collaborationArtifactView';
import { invokeOffice } from '@keeco/shared/api/office';
import { createClientCorrelationToken } from '@keeco/shared/api/idempotency';
import { ReferenceFilesBrowser } from '../workspace/ReferenceFilesBrowser';

export function CollaborationArtifactWorkspace({
  items,
  previewUrls = {},
  collaborationId,
  currentUserId,
  matters = [],
  collaborators = [],
  artifactCollection,
  onPreview
}: {
  items: CollaborationReferenceItem[];
  previewUrls?: Record<string, string>;
  collaborationId?: string;
  currentUserId?: string;
  currentMatterId?: string;
  matters?: CollaborationMatterContextItem[];
  collaborators?: VisibleCollaborator[];
  artifactCollection?: CollaborationArtifact[];
  onManage?: (artifact: CollaborationArtifact) => void;
  onCreate?: () => void;
  onPreview: (item: CollaborationReferenceItem) => void;
  onOpenMatter?: (matterId: string) => void;
  onCompose?: () => void;
}) {
  const { message } = AntdApp.useApp();
  const { openOfficePreview } = useOfficePreview();
  const documentIds = [
    ...new Set(
      (artifactCollection ? [] : items)
        .map((item) => item.officeDocumentId)
        .filter((id): id is string => Boolean(id))
    )
  ];
  const documents = useQueries({ queries: documentIds.map(artifactDocumentQuery) });
  const liveItems = items.map((item) => {
    const document = documents[documentIds.indexOf(item.officeDocumentId ?? '')]?.data;
    return document && document.documentId === item.officeDocumentId
      ? { ...item, officeDocumentVersion: document.version, officeDocumentDigest: document.digest }
      : item;
  });

  const matterIds = matters.map((item) => item.matter.matterId);
  const matterDocuments = useQuery({
    queryKey: ['collaboration-artifact-matter-documents', collaborationId, ...matterIds],
    queryFn: async () =>
      Promise.all(
        matters.slice(0, 24).map(async (item) => {
          try {
            const result = await mattersApi.documents(item.matter.matterId);
            return {
              matterId: item.matter.matterId,
              title: item.matter.title,
              state: item.matter.state,
              documents: result.data ?? []
            };
          } catch {
            return {
              matterId: item.matter.matterId,
              title: item.matter.title,
              state: item.matter.state,
              documents: []
            };
          }
        })
      ),
    enabled: Boolean(collaborationId) && matters.length > 0,
    staleTime: 30_000
  });

  const artifacts = useMemo(
    () =>
      artifactCollection?.map((artifact) => ({
        ...artifact,
        favorite: false
      })) ??
      buildCollaborationArtifacts({
        items: liveItems,
        matters: matters.map((item) => item.matter),
        matterDocuments: matterDocuments.data ?? [],
        collaborators,
        currentUserId,
        favorites: []
      }),
    [artifactCollection, liveItems, matters, matterDocuments.data, collaborators, currentUserId]
  );
  async function openArtifact(artifact: CollaborationArtifact) {
    const item = artifact.source;
    if (isOfficeDocumentArtifact(item) && (item.officeDocumentId || item.attachment)) {
      openOfficePreview({
        ...(item.officeDocumentId
          ? { documentId: item.officeDocumentId }
          : { attachmentId: item.attachment!.id }),
        name: item.title
      });
      return;
    }
    onPreview(item);
  }

  async function downloadArtifact(artifact: CollaborationArtifact) {
    const item = artifact.source;
    if (item.officeDocumentId && item.officeDocumentVersion) {
      try {
        // Export is a receipt-bearing mutation: without an Idempotency-Key the
        // server cannot settle a lost response through getoperation, so a retry
        // re-exports from scratch. The key makes the unknown-commit recovery
        // path (and repeated clicks) resolve to the same receipt.
        const exported = await invokeOffice(
          'export',
          { documentId: item.officeDocumentId },
          createClientCorrelationToken()
        );
        if (
          !exported.attachmentId ||
          exported.documentId !== item.officeDocumentId ||
          exported.version !== item.officeDocumentVersion ||
          (item.officeDocumentDigest &&
            exported.digest.replace(/^sha256:/, '') !==
              item.officeDocumentDigest.replace(/^sha256:/, ''))
        ) {
          throw new Error('文件版本已变化');
        }
        await downloadAgentAttachment(
          exported.attachmentId,
          exported.name || artifact.fileName || item.title
        );
      } catch {
        message.error('该版本文件下载失败，请重试。');
      }
      return;
    }
    if (item.attachment?.id) {
      try {
        await downloadAgentAttachment(item.attachment.id, item.title);
      } catch {
        message.error('文件下载失败，请重试。');
      }
      return;
    }
    if (
      !downloadArtifactContent({
        name: item.title,
        mediaType: item.mediaType,
        content: item.content,
        href: previewHref(item, previewUrls)
      })
    ) {
      message.warning('这份成果还存不下来。');
    }
  }

  return (
    <section className="agent-home-artifact-explorer" aria-label="任务成果">
      <ReferenceFilesBrowser
        label="产物"
        items={artifacts.map((artifact) => ({
          ...artifact.source,
          id: artifact.id,
          title: artifact.title
        }))}
        onOpen={(item) => {
          const artifact = artifacts.find((entry) => entry.id === item.id);
          if (artifact) void openArtifact(artifact);
        }}
        onRefresh={async () => {
          await Promise.all([
            ...documents.map((query) => query.refetch()),
            matterDocuments.refetch()
          ]);
        }}
        onDownload={async (item) => {
          const artifact = artifacts.find((entry) => entry.id === item.id);
          if (artifact) await downloadArtifact(artifact);
        }}
      />
    </section>
  );
}
function artifactDocumentQuery(documentId: string, targetVersion?: number) {
  return {
    queryKey: ['collaboration-artifact-document', documentId, targetVersion],
    queryFn: async () => {
      let document = await invokeOffice('inspect', { documentId });
      if (targetVersion && document.version !== targetVersion) {
        document = await invokeOffice('inspect', { documentId, targetVersion });
      }
      if (document.documentId !== documentId) throw new Error('Document preview mismatch');
      if (targetVersion && document.version !== targetVersion)
        throw new Error('Document version mismatch');
      return document;
    },
    staleTime: 30_000,
    retry: false as const
  };
}

function previewHref(item: CollaborationReferenceItem, previewUrls: Record<string, string>) {
  return item.attachment?.id ? previewUrls[item.attachment.id] : previewUrls[item.id];
}
