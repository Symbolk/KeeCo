import { z } from 'zod';
import { sessionDocumentReferenceSchema, type SessionDocumentReference } from '@keeco/contracts';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { apiQuery } from '@keeco/shared/api';
import type { FileEntry } from '@keeco/shared/api/types/files';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { FILE_CATALOG_CHANGED } from '@keeco/shared/host/fileCatalogEvents';
import { invokeOffice } from './api/office';

const title = z.string().trim().min(1).max(255);
const draftTemplateSchema = z.object({
  templateId: z.string().min(1),
  revisionId: z.string().min(1),
  name: title,
  format: z.enum(['docx', 'pptx', 'xlsx']),
  variant: z.string().optional()
});
export type DraftTemplate = z.infer<typeof draftTemplateSchema>;

const sourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('document'),
    id: z.string(),
    name: z.string().min(1).max(300),
    reference: sessionDocumentReferenceSchema
  }),
  z.object({
    kind: z.literal('attachment'),
    id: z.string(),
    name: z.string().min(1).max(300),
    fileId: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number()
  })
]);
export const materialDraftSchema = z.object({
  template: draftTemplateSchema,
  title,
  sources: z.array(sourceSchema).max(15),
  key: z.string().min(1),
  owner: z.string().min(1)
});
export type MaterialDraft = z.infer<typeof materialDraftSchema>;

function getEntry(entry: Pick<FileEntry, 'id' | 'kind'>, signal?: AbortSignal) {
  return apiQuery<FileEntry>('/api/v1/files/entry', {
    query: { id: entry.id, kind: entry.kind },
    signal
  });
}

export async function selectDraftSources(
  entries: FileEntry[],
  signal?: AbortSignal
): Promise<MaterialDraft['sources']> {
  return Promise.all(
    entries.map(async (listed) => {
      const entry = await getEntry(listed, signal);
      if (listed.id !== entry.id || listed.kind !== entry.kind || entry.version !== listed.version)
        throw new Error(copy('资料已更新，请重新选择。'));
      if (entry.kind === 'attachment')
        return {
          kind: 'attachment' as const,
          id: entry.id,
          name: entry.name,
          fileId: entry.artifactId ?? entry.id,
          mimeType: entry.mediaType,
          sizeBytes: entry.sizeBytes ?? 0
        };
      const view = await invokeOffice('inspect', { documentId: entry.id }, undefined, signal);
      if (
        entry.kind !== 'document' ||
        view.documentId !== entry.id ||
        view.version !== entry.version ||
        !view.format
      )
        throw new Error(copy('资料已更新，请重新选择。'));
      const isText = ['text', 'markdown', 'code'].includes(view.format);
      const count = view.result?.inspect?.characterCount;
      if (isText && (!Number.isSafeInteger(count) || !count || count < 1)) {
        throw new Error(copy('参考资料没有可读取的正文，请选择其他文件。'));
      }
      return {
        kind: 'document' as const,
        id: entry.id,
        name: entry.name,
        reference: sessionDocumentReferenceSchema.parse({
          selection: {
            documentId: entry.id,
            version: view.version,
            digest: view.digest,
            format: view.format,
            name: entry.name,
            ...(isText ? { startCharacter: 0, endCharacter: count } : {}),
            label: '参考资料'
          },
          intent: 'analyze',
          annotations: []
        })
      };
    })
  );
}

export function makeMaterialDraft(
  template: DraftTemplate,
  outputName: string,
  sources: MaterialDraft['sources'],
  owner: string
) {
  return materialDraftSchema.parse({
    template,
    title: outputName,
    sources,
    owner,
    key: createClientIdempotencyKey('office-material-draft')
  });
}

export function materialDraftPrompt(draft: MaterialDraft) {
  return copy(
    '请用《{{v0}}》起草《{{v1}}》。按所选资料替换模板里的示例和待填项，缺少的信息标为待确认，直接写进草稿。',
    {
      v0: draft.template.name,
      v1: draft.title
    }
  );
}

/** Create through the same pinned catalog as manual creation. Replaying a send
 * reuses this draft's create receipt, including its original write baseline. */
export async function prepareMaterialDraft(draft: MaterialDraft, signal?: AbortSignal) {
  if (!draft.sources.length) throw new Error(copy('请先选择起草所需的参考资料。'));
  await Promise.all(
    draft.sources.map(async (source) => {
      const entry = await getEntry(source, signal);
      if (
        entry.kind !== source.kind ||
        entry.id !== source.id ||
        (source.kind === 'document'
          ? entry.version !== source.reference.selection.version
          : (entry.artifactId ?? entry.id) !== source.fileId)
      )
        throw new Error(copy('参考资料已更新，请重新选择。'));
    })
  );
  const { template, title, key } = draft;
  const created = await invokeOffice(
    'create',
    {
      title,
      format: template.format,
      template: { templateId: template.templateId, revisionId: template.revisionId },
      ...(template.variant ? { variant: template.variant } : {})
    },
    key,
    signal
  );
  if (!created.documentId || created.format !== template.format)
    throw new Error(copy('未能确认起草文档，重试将恢复本次创建。'));
  const target = sessionDocumentReferenceSchema.parse({
    selection: {
      documentId: created.documentId,
      version: created.version,
      digest: created.digest,
      format: created.format,
      name: created.sourceName || created.name || title,
      label: '起草文档'
    },
    intent: 'edit',
    annotations: []
  });
  window.dispatchEvent(new Event(FILE_CATALOG_CHANGED));
  const references: SessionDocumentReference[] = draft.sources.flatMap((source) =>
    source.kind === 'document' ? [{ ...source.reference, intent: 'analyze' as const }] : []
  );
  return {
    references: [...references, target],
    attachments: draft.sources.flatMap((source) =>
      source.kind === 'attachment'
        ? [
            {
              fileId: source.fileId,
              name: source.name,
              sizeBytes: source.sizeBytes,
              mimeType: source.mimeType
            }
          ]
        : []
    )
  };
}
