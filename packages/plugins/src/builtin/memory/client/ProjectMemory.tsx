import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback } from 'react';
import type { SaveProjectMemory } from '@keeco/contracts';
import { useMemoryTransport } from './transport';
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
  const { projectMemoryApi } = useMemoryTransport();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const read = useCallback(
    async () => ({ ...(await projectMemoryApi.read(projectId)), private: false }),
    [projectId, projectMemoryApi]
  );
  const write = useCallback(
    (input: SaveProjectMemory) =>
      projectMemoryApi.save(projectId, {
        commandId: input.commandId,
        expectedRevision: input.expectedRevision,
        memory: input.memory,
        enabled: input.enabled
      }),
    [projectId, projectMemoryApi]
  );
  return (
    <MemoryDocument
      key={projectId}
      label={interfaceCopy('项目记忆')}
      active={active}
      scope={{ kind: 'project', id: projectId }}
      onBrowse={onBrowse}
      read={read}
      write={write}
    />
  );
}
