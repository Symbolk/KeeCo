import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback } from 'react';
import type { SaveProjectMemory } from '@keeco/contracts';
import { projectMemoryApi } from '../../shared/api/projectMemory';
import { MemoryDocument } from './MemoryDocument';

export function ProjectMemory({
  projectId,
  active,
  onBrowse
}: {
  projectId: string;
  active: boolean;
  onBrowse?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const read = useCallback(
    async () => ({ ...(await projectMemoryApi.read(projectId)), private: false }),
    [projectId]
  );
  const write = useCallback(
    (input: SaveProjectMemory) =>
      projectMemoryApi.save(projectId, {
        commandId: input.commandId,
        memory: input.memory,
        enabled: input.enabled
      }),
    [projectId]
  );
  return (
    <MemoryDocument
      key={projectId}
      label={interfaceCopy('项目记忆')}
      emptyDescription="记录项目中的长期约定与重要背景，启用后可供后续会话使用。"
      active={active}
      onBrowse={onBrowse}
      read={read}
      write={write}
    />
  );
}
