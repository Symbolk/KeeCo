import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { meetingResearchStatusLabel, type MeetingResearchOverview } from '@keeco/contracts';
import { Button } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

export function HomeMeetingResearch({ identity, enabled }: { identity: string; enabled: boolean }) {
  useInterfaceLanguage();
  const query = useInfiniteQuery({
    queryKey: ['home-dashboard', identity, 'meeting-research'],
    enabled,
    retry: false,
    staleTime: 4_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      apiGet<MeetingResearchOverview>(
        '/api/v1/meeting-research' + (pageParam ? `?after=${encodeURIComponent(pageParam)}` : ''),
        { signal }
      ),
    getNextPageParam: (page) => page.nextCursor
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  if (!enabled || (!items.length && !query.isError && !query.hasNextPage)) return null;
  return (
    <section className="home-day-group" aria-label={interfaceCopy('知伴跟进')}>
      <h2>{interfaceCopy('知伴跟进')}</h2>
      {query.isError && (
        <p className="home-section-status" role="alert">
          {interfaceCopy('会议跟进读取失败')}
          <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        </p>
      )}
      <ul className="home-list home-pending-list">
        {items.map((item) => (
          <li key={item.sessionId}>
            <Link
              className="home-pending-row"
              to={`/session/${encodeURIComponent(item.sessionId)}`}
            >
              <span className="home-pending-content">
                <strong>{item.question || item.title}</strong>
                <span>
                  {item.question ? `${item.title} · ` : ''}
                  {interfaceCopy(meetingResearchStatusLabel(item.status))}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <Button disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
          {interfaceCopy('加载更多')}
        </Button>
      )}
    </section>
  );
}
