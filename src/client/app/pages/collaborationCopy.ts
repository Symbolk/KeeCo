import { collaborationRequestFeedback } from './collaborationRequestFeedback';
import type {
  CollaboratorView,
  CollaborationMemoryView,
  CollaborationPurpose,
  PluginCombinationView
} from '@tlaic/shared/api';
import { collaborationRunsApi, collaborationsApi } from '@tlaic/shared/api';
import { normalizeCombination } from './PluginCombinationModal';

export interface CollaborationCopySource {
  collaborationId: string;
  title: string;
  purpose: CollaborationPurpose;
  latestRunId?: string;
}

export interface CollaborationCopySelection {
  collaborators: CollaboratorView[];
  plugins: PluginCombinationView;
  includeMemory: boolean;
}

export interface CollaborationCopyResult {
  collaborationId: string;
  name: string;
  purpose: CollaborationPurpose;
  plugins: PluginCombinationView;
  addedCollaboratorCount: number;
  failedCollaboratorCount: number;
  memoryCopied: boolean;
  memoryCopyNotice?: string;
}

export interface CollaborationCopySnapshot {
  collaborators: CollaboratorView[];
  plugins: PluginCombinationView;
  memoryText: string;
}

const COPY_NAME_MAX_CHARS = 160;
const COPY_NAME_SUFFIX = ' 副本';

export function copiedCollaborationName(title: string): string {
  const base = title.trim() || '未命名协作';
  const suffix = COPY_NAME_SUFFIX;
  const max = COPY_NAME_MAX_CHARS;
  const baseChars = Array.from(base);
  const suffixChars = Array.from(suffix);
  if (baseChars.length + suffixChars.length <= max) return `${base}${suffix}`;
  return `${baseChars.slice(0, max - suffixChars.length).join('')}${suffix}`;
}

export function collaboratorCopyKey(collaborator: CollaboratorView): string {
  return `${collaborator.principal.type}:${collaborator.principal.id}`;
}

export function isLockedCopyCollaborator(
  collaborator: CollaboratorView,
  currentUserId?: string
): boolean {
  return (
    collaborator.role === 'owner' ||
    (collaborator.principal.type === 'human' &&
      Boolean(currentUserId) &&
      collaborator.principal.id === currentUserId)
  );
}

export function pluginIdsFromCombination(combination?: PluginCombinationView): string[] {
  if (!combination) return [];
  return [
    ...new Set([
      ...combination.collaborationPluginIds,
      ...combination.agentOverrides.flatMap((item) => item.addPluginIds)
    ])
  ];
}

export function combinationFromSelectedPluginIds(
  source: PluginCombinationView | undefined,
  selectedIds: string[]
): PluginCombinationView {
  const selected = new Set(selectedIds);
  if (!source) {
    return normalizeCombination({
      collaborationPluginIds: selectedIds,
      agentOverrides: []
    });
  }
  return normalizeCombination({
    collaborationPluginIds: source.collaborationPluginIds.filter((id) => selected.has(id)),
    agentOverrides: source.agentOverrides.map((item) => ({
      ...item,
      addPluginIds: item.addPluginIds.filter((id) => selected.has(id)),
      excludePluginIds: item.excludePluginIds.filter((id) => selected.has(id))
    }))
  });
}

export function hasCopyableMemoryText(text: string): boolean {
  return (
    text
      .replace(/<[^>]+>/gu, '')
      .replace(/&nbsp;/giu, ' ')
      .trim().length > 0
  );
}

export function sourceCollaborationPreview(title: string): string {
  const normalized = title.trim() || '未命名协作';
  const characters = Array.from(normalized);
  return characters.length > 18 ? `${characters.slice(0, 18).join('')}…` : normalized;
}

export function copySelectionSummary({
  collaboratorCount,
  pluginCount,
  includeMemory
}: {
  collaboratorCount: number;
  pluginCount: number;
  includeMemory: boolean;
}): string {
  const parts = [
    `${collaboratorCount} 位协作者`,
    `${pluginCount} 个插件`,
    ...(includeMemory ? ['协作记忆'] : [])
  ];
  return `将复制 ${parts.join('、')}`;
}

export function collaborationMemoryText(memory?: CollaborationMemoryView): string {
  return memory?.documents.find((item) => item.entityType === 'collaboration')?.text ?? '';
}

export async function loadCollaborationCopySnapshot(
  source: CollaborationCopySource
): Promise<CollaborationCopySnapshot> {
  const [collaborators, run, memory] = await Promise.all([
    collaborationsApi.collaborators(source.collaborationId).then((result) => result.data ?? []),
    source.latestRunId
      ? collaborationRunsApi.run(source.collaborationId, source.latestRunId)
      : Promise.resolve(undefined),
    collaborationsApi.memory(source.collaborationId)
  ]);
  return {
    collaborators: collaborators.filter((item) => item.status === 'active'),
    plugins: run?.plugins
      ? normalizeCombination(run.plugins)
      : { collaborationPluginIds: [], agentOverrides: [] },
    memoryText: collaborationMemoryText(memory)
  };
}

export async function copyCollaborationWorkspace(input: {
  sourceCollaborationId: string;
  sourceTitle: string;
  purpose: CollaborationPurpose;
  selection: CollaborationCopySelection;
  currentUserId?: string;
}): Promise<CollaborationCopyResult> {
  const name = copiedCollaborationName(input.sourceTitle);
  const created = await collaborationsApi.create({ name, purpose: input.purpose });
  const destId = created.collaboration.collaborationId;
  const toAdd = input.selection.collaborators.filter(
    (item) => item.status === 'active' && !isLockedCopyCollaborator(item, input.currentUserId)
  );
  const results = await Promise.allSettled(
    toAdd.map((item) =>
      collaborationsApi.addCollaborator({
        collaborationId: destId,
        principalType: item.principal.type,
        principalId: item.principal.id,
        role: item.role === 'owner' ? 'contributor' : item.role,
        scope: 'collaboration'
      })
    )
  );
  const failedCollaboratorCount = results.filter((result) => result.status === 'rejected').length;
  let memoryCopied = false;
  let memoryCopyNotice: string | undefined;
  if (input.selection.includeMemory) {
    try {
      memoryCopied = await copyCollaborationMemory(input.sourceCollaborationId, destId);
      if (!memoryCopied) memoryCopyNotice = '所选记忆未复制，请在新协作中核对。';
    } catch (error) {
      // The destination already exists. Return its identity even if a later write is uncertain.
      memoryCopyNotice = collaborationRequestFeedback(
        error,
        '记忆复制结果尚未确认，请在新协作中核对。'
      );
    }
  }
  return {
    collaborationId: destId,
    name,
    purpose: input.purpose,
    plugins: input.selection.plugins,
    addedCollaboratorCount: toAdd.length - failedCollaboratorCount,
    failedCollaboratorCount,
    memoryCopied,
    ...(memoryCopyNotice ? { memoryCopyNotice } : {})
  };
}

async function copyCollaborationMemory(
  sourceCollaborationId: string,
  destCollaborationId: string
): Promise<boolean> {
  const [source, dest] = await Promise.all([
    collaborationsApi.memory(sourceCollaborationId),
    collaborationsApi.memory(destCollaborationId)
  ]);
  const sourceDoc = source.documents.find((item) => item.entityType === 'collaboration');
  const destDoc = dest.documents.find((item) => item.entityType === 'collaboration');
  if (!hasCopyableMemoryText(sourceDoc?.text ?? '') || !destDoc?.canEditText) {
    return false;
  }
  await collaborationsApi.updateMemory({
    collaborationId: destCollaborationId,
    entityType: 'collaboration',
    entityId: destDoc.entityId,
    section: 'text',
    text: sourceDoc?.text ?? '',
    expectedRevision: destDoc.revision
  });
  return true;
}
