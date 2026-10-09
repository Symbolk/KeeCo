import type { SessionPluginSelection } from '@keeco/contracts';
import {
  executorSealFacts,
  type BoundTool,
  type ExecutionPrincipal,
  type ExecutionTarget
} from '@keeco/agent-runtime';
import type { NativeTextOptions } from './cordis-native-text.js';
import { nativeCapability, nativePluginKey, ownedNativePlugin } from './cordis-native-executor.js';

export async function resolveSessionPlugins(
  options: NativeTextOptions,
  targets: readonly ExecutionTarget[],
  principal: ExecutionPrincipal,
  selections: readonly SessionPluginSelection[]
): Promise<BoundTool[]> {
  if (principal.subject.kind !== 'user')
    throw new Error('Interactive plugin selection requires a user');
  const result: BoundTool[] = [];
  for (const selection of selections) {
    const owned = await ownedNativePlugin(options, principal.tenantId, selection.installationId);
    const native = nativeCapability(options, selection.installationId);
    if (
      !owned ||
      !native ||
      native.generation.id !== owned.generation.id ||
      !selection.operations.length ||
      new Set(selection.operations).size !== selection.operations.length ||
      selection.operations.some((op) => !native.operations.some((v) => v.name === op))
    )
      throw new Error('Native plugin or selected operation unavailable');
    // New runs follow the installation's effective version. The browser's
    // observed controlVersion may predate an update; it is not a version pin.
    // The resulting binding seals this generation for the lifetime of the run.
    const capabilityId = `plugin.${nativePluginKey(selection.installationId)}`;
    const capability = targets.map((t) => t.describeCapability?.(capabilityId)).find(Boolean);
    if (!capability) throw new Error('Native plugin executor unavailable');
    result.push({
      capability: capabilityId,
      capabilityVersion: capability.version,
      operations: [...selection.operations],
      publicationId: owned.generation.publicationId,
      ...executorSealFacts(targets, capability),
      plugin: {
        installationId: owned.installation.id,
        installationControlVersion:
          owned.installation.effectiveVersion ?? owned.installation.controlVersion,
        packageKey: owned.pkg.packageKey,
        packageVersion: owned.pkg.version,
        packageDigest: owned.pkg.digest
      }
    });
  }
  return result;
}
