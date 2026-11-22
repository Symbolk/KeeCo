import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { SessionActivityIndicator } from './SessionActivityIndicator';
import { SessionHistoryLabel } from './SessionHistoryLabel';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SidebarLink } from '@keeco/components/advanced/SidebarNavigation';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { Pin } from 'lucide-react';
import { getSessionDetail } from './sessionApi';
import { useSessionPins } from './sessionOrganization';
import { SessionProjectMenu } from './SessionProjectMenu';
import type { SessionSummary } from './types';
import { NativeAgentBadge } from '../permissions/NativeAgentBadge';

export function PinnedSessions({
  heading,
  activeId,
  reload,
  search,
  onOpen
}: {
  heading?: string;
  activeId: string | null;
  reload: number;
  search: string;
  onOpen: () => void;
}) {
  useInterfaceLanguage();
  const pins = useSessionPins();
  const [rows, setRows] = useState<Record<string, SessionSummary | null | undefined>>({});
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    // Refreshes (tab focus, metadata changes) must keep rendered rows in
    // place: clearing here flashed every pin back to a placeholder on each
    // refocus. The parent keys this section by identity, so a remount is the
    // only reset needed; refetches merge into the existing rows instead.
    // Pins are resolved independently of the paginated recent list, including older sessions.
    void Promise.all(
      pins.ids.map(async (id) => {
        try {
          const detail = await getSessionDetail(id);
          if (active) setRows((rows) => ({ ...rows, [id]: detail.session }));
        } catch {
          if (active) setRows((rows) => ({ ...rows, [id]: null }));
        }
      })
    );
    return () => {
      active = false;
    };
  }, [pins.ids, pins.identity, reload, retry]);
  if (!pins.ids.length) return null;
  return (
    <section className="sess-project-nav" aria-label={interfaceCopy('置顶会话')}>
      <div className="sess-project-heading">
        <h2>{heading ?? interfaceCopy('置顶会话')}</h2>
      </div>
      {pins.ids.map((id) => {
        const session = rows[id];
        if (!session)
          return (
            <div className="sess-muted sess-project-empty" key={id}>
              {session === null ? (
                <>
                  {interfaceCopy('会话暂不可用')}{' '}
                  <ControlButton
                    className="sess-text-button"
                    onClick={() => setRetry((value) => value + 1)}
                  >
                    {interfaceCopy('重试')}
                  </ControlButton>
                  <ControlButton
                    className="sess-text-button"
                    onClick={() => {
                      try {
                        pins.toggle(id);
                      } catch (cause) {
                        setError((cause as Error).message);
                      }
                    }}
                  >
                    {interfaceCopy('取消置顶')}
                  </ControlButton>
                </>
              ) : (
                <StatusNotice as="span" tone="info" role="status">
                  {interfaceCopy('读取置顶会话…')}
                </StatusNotice>
              )}
            </div>
          );
        if (search && !session.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
          return null;
        return (
          <SessionProjectMenu key={id} session={session}>
            <SidebarLink
              draggable={false}
              className="sess-history-entry"
              to={`/session/${encodeURIComponent(id)}`}
              onClick={onOpen}
              aria-current={id === activeId ? 'page' : undefined}
            >
              <Pin size={14} />
              <NativeAgentBadge
                iconOnly
                fallback={session.scheduledTask ? 'automation' : 'keeco'}
                source={session.externalAgent}
              />
              <SessionHistoryLabel session={session} />
              <SessionActivityIndicator sessionId={session.id} />
              {session.lifecycle === 'archived' ? <small>{interfaceCopy('归档')}</small> : null}
            </SidebarLink>
          </SessionProjectMenu>
        );
      })}
      {error ? (
        <StatusNotice as="p" tone="error" role="alert" className="sess-muted">
          {error}
        </StatusNotice>
      ) : null}
    </section>
  );
}
