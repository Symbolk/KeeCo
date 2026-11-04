import type { PermissionOffer } from './capability-permissions-core.js';

export function documentDeclarationScope(
  capability: string,
  args: Record<string, unknown>,
  declared: PermissionOffer['scope'],
  current: PermissionOffer['scope']
): PermissionOffer['scope'] {
  const operation =
    capability === 'session.office'
      ? args.operation
      : capability.startsWith('office.')
        ? capability.slice(7)
        : null;
  const input = capability === 'session.office' || 'arguments' in args ? args.arguments : args;
  if (
    typeof operation !== 'string' ||
    !['transact', 'compose', 'undo'].includes(operation) ||
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    declared.kind !== 'resources' ||
    current.kind !== 'resources'
  )
    return current;
  const baseline = declared.officeTask?.document,
    head = current.officeTask?.document;
  const request = input as Record<string, unknown>;
  if (
    !baseline ||
    !head ||
    baseline.documentId !== head.documentId ||
    baseline.documentId !== request.documentId ||
    baseline.version !== request.baseVersion ||
    baseline.digest !== request.baseDigest
  )
    return current;
  // The original declaration and arguments pin this exact inspected revision.
  // Office checks that explicit baseline under its document lock. A successful
  // mutation advances the head; it does not change this call's declared scope.
  // All other current policy/resource fields still participate in comparison.
  return {
    ...current,
    officeTask: {
      ...current.officeTask!,
      document: { ...head, version: baseline.version, digest: baseline.digest }
    }
  };
}
