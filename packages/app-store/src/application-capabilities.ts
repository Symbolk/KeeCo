import type { AppCapabilityBinding, AppDefinition, ResolvedAppCapability } from '@keeco/contracts';
import { sha256Hex } from '@keeco/contracts/sha256';

/** Stable within a definition, never an installation identity or an execution grant. */
export function discoveredApplicationCapabilityKey(declarationKey: string, exportName: string) {
  return `discovery.${sha256Hex(JSON.stringify([declarationKey, exportName]))}`;
}

/** Resolve against the immutable declaration and host binding together. Dynamic
 * export names are untrusted; a matching title, prefix or component is insufficient. */
export function applicationCapabilityDeclaredForSession(
  definition: AppDefinition,
  capability: ResolvedAppCapability,
  binding: AppCapabilityBinding
) {
  if (
    binding.capabilityId !== capability.id ||
    binding.installationId !== capability.installationId ||
    binding.installationRevisionId !== capability.installationRevisionId
  )
    return false;
  const declared = definition.capabilities.find((declaration) => {
    if (declaration.kind === 'discovery')
      return (
        declaration.component === binding.componentKey &&
        capability.key ===
          discoveredApplicationCapabilityKey(declaration.key, binding.exportName) &&
        (declaration.exports.mode === 'discover' ||
          declaration.exports.names.includes(binding.exportName))
      );
    return (
      declaration.key === capability.key &&
      declaration.kind === capability.kind &&
      declaration.implementation.component === binding.componentKey &&
      declaration.implementation.export === binding.exportName
    );
  });
  return Boolean(
    declared &&
    definition.entrypoints.some(
      (entry) => entry.action === 'use-in-session' && entry.capabilityKeys.includes(declared.key)
    )
  );
}
