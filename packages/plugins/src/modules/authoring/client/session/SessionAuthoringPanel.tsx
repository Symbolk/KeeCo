import type { ComponentProps } from 'react';
import { AuthoringToolApprovals } from './AuthoringToolApprovals';
import { SessionCreationCards } from './SessionCreationCards';
import { SessionOptimizationCards } from './SessionOptimizationCards';
import type { useSessionCreators } from './useSessionCreators';
import type { useSessionOptimizations } from './useSessionOptimizations';

export function SessionAuthoringPanel({
  sessionId,
  readOnly,
  creators,
  optimizers,
  onUse
}: {
  sessionId?: string;
  readOnly: boolean;
  creators: ReturnType<typeof useSessionCreators>;
  optimizers: ReturnType<typeof useSessionOptimizations>;
  onUse: ComponentProps<typeof SessionCreationCards>['onUse'];
}) {
  return (
    <div className="sess-changes-authoring">
      {sessionId && (
        <AuthoringToolApprovals
          sessionId={sessionId}
          enabled={
            !readOnly &&
            (creators.creations.some((job) => job.state === 'testing') ||
              optimizers.jobs.some((job) => job.state === 'running'))
          }
        />
      )}
      <SessionOptimizationCards {...optimizers} />
      <SessionCreationCards
        creations={creators.creations}
        busyId={creators.busyId}
        error={creators.error}
        readOnly={readOnly}
        onDecision={creators.onDecision}
        onPrepare={creators.onPrepare}
        onExecution={creators.onExecution}
        onCancel={creators.onCancel}
        onResume={creators.onResume}
        cancelBusyId={creators.cancelBusyId}
        onUse={onUse}
      />
    </div>
  );
}
