import type {
  MemoryDocumentView,
  MemoryScopeRef,
  MemoryRecallPreviewInput
} from '@keeco/contracts';
import { LINKEEMEM_RECALL, type ContextPolicyService } from '@keeco/harness';
import { CoreMemoryError, memoryMaterialDigest } from '@keeco/memory/portable';

/** A read-only preview using the same document authority and active selection policy. */
export async function previewMemoryRecall<Actor>(
  service: { document(actor: Actor, scope: MemoryScopeRef): Promise<MemoryDocumentView> },
  actor: Actor,
  input: MemoryRecallPreviewInput,
  policy: Pick<ContextPolicyService, 'select'>,
  signal: AbortSignal
) {
  const records = await Promise.all(
    input.scopes.map(async (scope) => ({
      scope,
      document: await service.document(actor, scope)
    }))
  );
  const materials = records
    .filter((r) => r.document.enabled && r.document.memory.text)
    .map((r) => ({
      key: JSON.stringify(r.scope),
      revision: String(r.document.revision),
      digest: memoryMaterialDigest(r.document.memory.text),
      text: r.document.memory.text
    }));
  const selection = await policy.select(
    { query: input.query, materials, maxBytes: input.maxBytes },
    signal,
    LINKEEMEM_RECALL
  );
  for (const record of records) {
    if ((await service.document(actor, record.scope)).revision !== record.document.revision)
      throw new CoreMemoryError('memory_conflict');
  }
  return {
    selection,
    records: records.map((r) => ({
      scope: r.scope,
      revision: r.document.revision,
      enabled: r.document.enabled,
      private: r.document.private,
      disposition:
        selection.materials.find((m) => m.key === JSON.stringify(r.scope))?.disposition ??
        'disabled',
      text: selection.selected.includes(JSON.stringify(r.scope)) ? r.document.memory.text : null
    }))
  };
}
