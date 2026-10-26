import { ApplicationSurface } from '../plugins/runtime';
export function ProjectMemory({
  projectId,
  active,
  onBrowse
}: {
  projectId: string;
  active: boolean;
  onBrowse?: () => void;
}) {
  return (
    <ApplicationSurface
      slot="project.panel"
      id="memory.project"
      project={{ id: projectId, active, ...(onBrowse ? { onBrowse } : {}) }}
    />
  );
}
