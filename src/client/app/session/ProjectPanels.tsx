import { ApplicationSlot } from '../plugins/runtime';
export function ProjectPanels({
  projectId,
  active,
  onBrowse
}: {
  projectId: string;
  active: boolean;
  onBrowse?: () => void;
}) {
  return (
    <ApplicationSlot
      name="project.panel"
      owner={{ project: { id: projectId, active, ...(onBrowse ? { onBrowse } : {}) } }}
    />
  );
}
