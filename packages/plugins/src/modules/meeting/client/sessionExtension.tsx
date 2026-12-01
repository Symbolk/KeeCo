import { useLocation } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import {
  useSessionContribution,
  type SessionExtensionOwner
} from '@keeco/shared/pluginUI/sessionExtensions';
import { MeetingAgendaHandoff } from '@keeco/plugins/agenda/client';
import { useResidentMeeting } from './resident';
import {
  meetingWorkspacePane,
  useMeetingComposerContribution,
  useMeetingSessionContribution
} from './index';

function NewSessionExtension(owner: SessionExtensionOwner) {
  const composer = useMeetingComposerContribution();
  useSessionContribution(owner, { key: 'keeco.meeting', composer });
  return null;
}
function MeetingSessionExtension({ scopeKey, sessionId, workspace }: SessionExtensionOwner) {
  const { user } = useAuth();
  const subjectId = authSubjectId(user);
  const location = useLocation();
  const meeting = useResidentMeeting(
    sessionId,
    subjectId,
    new URLSearchParams(location.search).get('meeting') === '1',
    workspace ? meetingWorkspacePane(workspace) : undefined
  );
  const contribution = useMeetingSessionContribution(meeting, {
    scope: scopeKey,
    beforeControls:
      sessionId && subjectId ? (
        <MeetingAgendaHandoff sessionId={sessionId} subjectId={subjectId} meeting={meeting} />
      ) : undefined
  });
  useSessionContribution({ scopeKey, sessionId }, contribution);
  return null;
}
export function MeetingExtension(owner: SessionExtensionOwner) {
  return owner.sessionId ? (
    <MeetingSessionExtension {...owner} />
  ) : (
    <NewSessionExtension {...owner} />
  );
}
