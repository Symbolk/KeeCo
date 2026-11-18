import { formatDateTime } from '@keeco/shared/dateTime';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { sessionTitle } from './sessionTitle';

export function SessionHistoryLabel({
  session,
  projectName
}: {
  session: { title: string; scheduledAt?: string; personalCompanion?: boolean };
  projectName?: string | undefined;
}) {
  return (
    <span className="sess-history-line">
      <span>{sessionTitle(session)}</span>
      {session.scheduledAt && (
        <small>
          <time dateTime={session.scheduledAt} title={interfaceCopy('计划时间')}>
            {formatDateTime(session.scheduledAt)}
          </time>
        </small>
      )}
      {projectName && <small>{projectName}</small>}
    </span>
  );
}
