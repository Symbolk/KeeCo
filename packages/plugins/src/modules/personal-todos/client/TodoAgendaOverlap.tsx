import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import type { AgendaSnapshot } from '@keeco/contracts';
import { linkedAgendaOverlaps } from '@keeco/plugins/agenda/occurrences';
import { apiGet } from '@keeco/shared/api';
import { formatDateTime } from '@keeco/shared/dateTime';

export function TodoAgendaOverlap({
  identity,
  eventIds
}: {
  identity: string;
  eventIds: string[];
}) {
  const [open, setOpen] = useState(false);
  const agenda = useQuery({
    queryKey: ['home-dashboard', identity, 'agenda'],
    queryFn: ({ signal }) => apiGet<AgendaSnapshot>('/api/v1/meeting-agenda', { signal }),
    enabled: open,
    retry: false
  });
  const result =
    open && agenda.data && !agenda.isError
      ? linkedAgendaOverlaps(agenda.data, eventIds)
      : undefined;
  return (
    <div>
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '收起时间核对' : '核对关联日程时间'}
      </Button>
      {open && agenda.isFetching && (
        <StatusNotice as="p" tone="loading" role="status">
          正在读取日程
        </StatusNotice>
      )}
      {open && agenda.isError && (
        <StatusNotice as="p" tone="warning" role="alert">
          无法读取日程。<Button onClick={() => void agenda.refetch()}>重试</Button>
        </StatusNotice>
      )}
      {result && !agenda.isFetching && (
        <>
          {result.matchedIds.length < new Set(eventIds).size && (
            <p>部分关联日程缺少可核对的有效时段。</p>
          )}
          {result.overlaps.length ? (
            <ul aria-label="时间重叠的日程">
              {result.overlaps.map((event) => (
                <li key={event.id}>
                  <Link to={'/session/agenda?agendaEvent=' + encodeURIComponent(event.id)}>
                    {event.title}
                  </Link>
                  {' · '}
                  {formatDateTime(event.startsAt!)} – {formatDateTime(event.endsAt!)}
                </li>
              ))}
            </ul>
          ) : (
            result.matchedIds.length > 0 && <p>当前可见日程中没有重叠时段。</p>
          )}
        </>
      )}
    </div>
  );
}
