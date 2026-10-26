import {
  validModelDispatchInput,
  validNativeModelEntry,
  type CallCorrelationRecord
} from '@keeco/harness';
import {
  memoryMaterialDigest,
  parseResourceMemoryMaterials
} from '@keeco/plugins/builtin/memory/materials';

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Presence only. Source names and text stay behind the memory inspection authorization. */
export function hasEnteredMemory(
  call: CallCorrelationRecord,
  scope: { tenantId: string; sessionId: string; userId?: string }
): boolean {
  const input = call.modelInput;
  if (
    call.kind !== 'model' ||
    !validModelDispatchInput(input) ||
    !validNativeModelEntry(input) ||
    input.entry.phase !== 'entered'
  )
    return false;
  const evidence = input.request['contextEvidence'];
  if (!Array.isArray(evidence)) return false;
  const assemblies = evidence.map(record).filter((entry) => entry?.['kind'] === 'keeco.references');
  if (assemblies.length !== 1) return false;
  const references = record(assemblies[0]?.['value'])?.['references'];
  if (!Array.isArray(references)) return false;
  const entries = references.map(record).filter((entry) => entry?.['id'] === 'keeco.core-memory');
  if (entries.length !== 1) return false;
  const entry = entries[0]!;
  const content = entry['content'];
  if (typeof content !== 'string' || !content || memoryMaterialDigest(content) !== entry['digest'])
    return false;
  try {
    const memory = parseResourceMemoryMaterials(JSON.parse(content));
    return (
      memory.scope.tenantId === scope.tenantId &&
      memory.scope.sessionId === scope.sessionId &&
      !!scope.userId &&
      memory.scope.userId === scope.userId &&
      memory.materials.some((material) => !!material.text.trim())
    );
  } catch {
    return false;
  }
}
