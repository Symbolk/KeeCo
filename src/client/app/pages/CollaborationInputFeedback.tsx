import type { CollaborationRunView } from '@tlaic/shared/api';

export function CollaborationInputFeedback({
  run
}: {
  run?: Pick<CollaborationRunView, 'status' | 'userInputs'>;
}) {
  if (!run?.userInputs?.length || !['received', 'planning', 'running'].includes(run.status)) {
    return null;
  }
  return (
    <p role="status" className="agent-home-run-timing">
      回复已收到，正在继续处理…
    </p>
  );
}
