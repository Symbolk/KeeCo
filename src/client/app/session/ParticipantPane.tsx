import { useSessionApi } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
/**
 * 统一 Session — ParticipantPane: on-demand participants (US10/US11; UX §7).
 * The roster comes from the session's OWN membership authority
 * (`GET /api/v1/sessions/:id/members`) — the same rows invites and revokes
 * write. The collaboration roster is not consulted: it retires with its
 * package. Sessions without other members still show the viewer's own role,
 * honestly.
 */

import type { JSX } from 'react';

import { useEffect, useState } from 'react';
import { ApiError } from '@keeco/shared/api';

import type { SessionDetail, SessionMemberView } from './types';

interface ParticipantPaneProps {
  sessionId: string | null;
  detail?: SessionDetail | null;
  role?: string | null;
  policyRevision?: number;
}

export default function ParticipantPane({
  sessionId,
  detail,
  role,
  policyRevision
}: ParticipantPaneProps): JSX.Element | null {
  const { listSessionMembers } = useSessionApi();

  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [members, setMembers] = useState<SessionMemberView[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setMembers(null);
    setLoaded(false);
    setError(undefined);
    if (!sessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const roster = await listSessionMembers(sessionId);
        if (!cancelled) setMembers(roster.members);
      } catch (error) {
        if (!cancelled)
          setError(
            error instanceof ApiError && error.status === 404
              ? '会话不可访问，请刷新会话。'
              : '参与方读取失败，请重试。'
          );
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, policyRevision, reload]);

  if (!sessionId) return null;
  return (
    <section className="sess-participant-pane" aria-label={interfaceCopy('参与方')}>
      <h3>{interfaceCopy('参与方')}</h3>
      <p className="sess-participant-self">
        {interfaceCopy('我的角色：')}
        {role ?? detail?.role ?? '…'}
      </p>
      {error ? (
        <p role="alert">
          {error}
          <ControlButton htmlType="button" onClick={() => setReload((current) => current + 1)}>
            {interfaceCopy('重试')}
          </ControlButton>
        </p>
      ) : null}
      {members ? (
        members.length > 0 ? (
          <ul>
            {members.map((member) => (
              <li key={`${member.principalType}:${member.principalId}`} data-status={member.status}>
                {member.principalType === 'agent' ? 'Agent' : interfaceCopy('成员')} · {member.role}
                {member.status !== 'active' ? ` · ${member.status}` : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p className="sess-participant-none">{interfaceCopy('当前会话没有其他成员。')}</p>
        )
      ) : error ? null : loaded ? (
        <p className="sess-participant-none">{interfaceCopy('暂无成员信息。')}</p>
      ) : (
        <p className="sess-participant-none">{interfaceCopy('读取中…')}</p>
      )}
    </section>
  );
}
