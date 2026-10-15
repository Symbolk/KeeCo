import { documentScopeIntentsCompatible, type SessionDocumentReference } from '@keeco/contracts';

export interface OfficePreparedBaseline {
  documentId: string;
  version: number;
  digest: string;
  snapshotId?: string;
  savedDigest?: string;
}

/** Capture is synchronous: all targets freeze before the first save awaits. */
export interface OfficeRequestCapture {
  draftSequence: number;
  prepare(): Promise<OfficePreparedBaseline>;
}

export type OfficeRequestPreparer = (
  references: readonly SessionDocumentReference[]
) => OfficeRequestCapture;

export class OfficeRequestPreparationError extends Error {
  constructor(
    message: string,
    readonly preparedReferences: SessionDocumentReference[],
    cause: unknown
  ) {
    super(message, { cause });
    this.name = 'OfficeRequestPreparationError';
  }
}

export function captureOfficeRequest(
  references: readonly SessionDocumentReference[],
  resolve: (documentId: string) => OfficeRequestPreparer | undefined
): { prepare(): Promise<SessionDocumentReference[]> } {
  const frozen = structuredClone(references);
  if (
    !documentScopeIntentsCompatible(
      frozen.map((reference) => ({ ...reference.selection, intent: reference.intent }))
    )
  )
    throw new Error('重叠范围有不同处理方式，请先选择保留的要求；文档尚未保存，请求没有派发。');
  const groups = new Map<string, SessionDocumentReference[]>();
  for (const reference of frozen) {
    const id = reference.selection.documentId;
    const group = groups.get(id) ?? [];
    group.push(reference);
    groups.set(id, group);
  }
  const captures = [...groups].map(([id, group]) => {
    const preparer = resolve(id);
    if (!preparer) throw new Error(`请打开 ${group[0]!.selection.name}，恢复文档草稿后再发送。`);
    return { id, group, capture: preparer(group) };
  });
  return {
    async prepare() {
      const prepared = new Map<string, OfficePreparedBaseline>();
      const referencesWithReceipts = () =>
        frozen.map((reference) => {
          const baseline = prepared.get(reference.selection.documentId);
          if (!baseline) return reference;
          const selection = {
            ...reference.selection,
            version: baseline.version,
            digest: baseline.digest
          };
          return {
            ...reference,
            snapshotId: baseline.snapshotId,
            savedDigest: baseline.savedDigest,
            selection,
            draftSequence: captures.find(({ id }) => id === baseline.documentId)!.capture
              .draftSequence,
            annotations: reference.annotations.map((annotation) => ({
              ...annotation,
              selection: {
                ...annotation.selection,
                version: baseline.version,
                digest: baseline.digest
              }
            }))
          };
        });
      // Cross-file saves have independent receipts. A later failure prevents
      // dispatch of the entire request, while earlier saves remain real facts.
      const results = await Promise.allSettled(
        captures.map(async ({ id, capture }) => {
          const baseline = await capture.prepare();
          if (
            baseline.documentId !== id ||
            !Number.isSafeInteger(baseline.version) ||
            baseline.version < 1 ||
            !/^[a-f0-9]{64}$/.test(baseline.digest)
          )
            throw new Error('保存回读未返回匹配的文档基线。');
          prepared.set(id, baseline);
        })
      );
      const failed = results.findIndex((result) => result.status === 'rejected');
      if (failed >= 0) {
        const result = results[failed]!;
        const cause: unknown = result.status === 'rejected' ? result.reason : undefined;
        const completed = [...prepared.keys()].map((id) => groups.get(id)![0]!.selection.name);
        throw new OfficeRequestPreparationError(
          `${captures[failed]!.group[0]!.selection.name} 准备未完成，整批请求尚未发送。${
            completed.length ? `已准备：${completed.join('、')}，这些保存不会回滚。` : ''
          }${cause instanceof Error ? cause.message : ''}`,
          referencesWithReceipts(),
          cause
        );
      }
      return referencesWithReceipts();
    }
  };
}
