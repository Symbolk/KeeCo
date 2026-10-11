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
      label="项目记忆"
      active={active}
      onBrowse={onBrowse}
      read={read}
      write={write}
    />
  );
}
