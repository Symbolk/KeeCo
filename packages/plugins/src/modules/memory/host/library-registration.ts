import type { StandardActor, StandardPluginService } from '@keeco/plugin-platform';
import { isLinkeeMemRegistration } from '../public.js';

export function ownedMemoryLibraryComponent(
  actor: StandardActor,
  {
    installation,
    revision
  }: Pick<Awaited<ReturnType<StandardPluginService['inspect']>>, 'installation' | 'revision'>
) {
  if (
    actor.subjectKind === 'user' &&
    installation.scopeKind === 'user' &&
    installation.scopeId === actor.subjectId &&
    installation.observedState !== 'tombstoned'
  )
    return revision.components.find(
      (c) => c.kind === 'mcp-server' && isLinkeeMemRegistration(revision.packageKey, c.id)
    );
}
