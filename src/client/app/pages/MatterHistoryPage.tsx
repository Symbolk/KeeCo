import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Button, ContentState } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import {
  useMatter,
  useMatterEvents,
  useMatterFacts,
  useMatterMemory,
  useMatterMembers
} from '@keeco/plugins/builtin/work-management/client/hooks';
import '@keeco/plugins/builtin/work-management/client/MattersPage.css';

/** Old links retain authorized history without reviving the retired workflow. */
export default function MatterHistoryPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [search] = useSearchParams();
  const id = search.get('matterId')?.trim();
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;
  const back =
    typeof from === 'string' && (from === '/matters' || from.startsWith('/matters?'))
      ? from
      : '/matters';
  return <MatterHistory key={id} id={id} back={back} />;
}
function MatterHistory({ id, back }: { id: string | undefined; back: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { status } = useAuth();
  const [pages, setPages] = useState([0]);
  const options = { enabled: status === 'authenticated', retry: false };
  const record = useMatter(id, options);
  const memory = useMatterMemory(id, options);
  const facts = useMatterFacts(id, undefined, options);
  const events = useMatterEvents(id, pages[pages.length - 1], options);
  const members = useMatterMembers(id, options);
  if (!id)
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('历史记录链接不完整。')}
        actions={<Link to={back}>{interfaceCopy('返回历史事项')}</Link>}
      />
    );
  if (status !== 'authenticated')
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('请登录后查看历史事项。')}
        actions={<Link to="/login">{interfaceCopy('前往登录')}</Link>}
      />
    );
  if (record.isLoading)
    return <ContentState layout="fill" busy title={interfaceCopy('正在读取历史记录…')} />;
  if (record.error || !record.data)
    return (
      <ContentState
        layout="fill"
        tone="error"
        title={interfaceCopy('历史记录不可读取，或你已没有访问权限。')}
        actions={
          <>
            <Button type="text" onClick={() => void record.refetch()}>
              {interfaceCopy('重试')}
            </Button>
            <Link to={back}>{interfaceCopy('返回历史事项')}</Link>
          </>
        }
      />
    );
  const names = new Map(
    record.data.aggregates?.members.map((member) => [member.id, member.displayName])
  );
  const eventPage = events.data?.data ?? [];
  return (
    <main className="matters-page" aria-label={interfaceCopy('历史事项详情')}>
      <Link to={back}>{interfaceCopy('返回历史事项')}</Link>
      <h1>{record.data.title}</h1>
      <p>{interfaceCopy('此事项已保留为只读历史。后续工作请在会话或项目中继续。')}</p>
      <p>{record.data.description}</p>
      <h2>{interfaceCopy('记录正文')}</h2>
      <p style={{ whiteSpace: 'pre-wrap' }}>
        {memory.isLoading
          ? interfaceCopy('正在读取…')
          : memory.data?.text || interfaceCopy('无正文')}
      </p>
      <h2>{interfaceCopy('事实与决定')}</h2>
      <ul>
        {facts.data?.data.map((fact) => (
          <li key={fact.factId}>{fact.summary || fact.key}</li>
        ))}
      </ul>
      <h2>{interfaceCopy('成员')}</h2>
      <ul>
        {members.data?.data.map((member) => (
          <li key={member.principal.id}>{names.get(member.principal.id) || member.principal.id}</li>
        ))}
      </ul>
      <h2>{interfaceCopy('历史事件')}</h2>
      <ul>
        {eventPage.map((event) => (
          <li key={event.eventId}>
            {event.payload.summary || event.type} · {event.occurredAt}
          </li>
        ))}
      </ul>
      <nav aria-label={interfaceCopy('历史事件分页')}>
        <Button
          type="text"
          disabled={pages.length === 1 || events.isFetching}
          onClick={() => setPages((current) => current.slice(0, -1))}
        >
          {interfaceCopy('上一页')}
        </Button>
        <Button
          type="text"
          disabled={eventPage.length < 100 || events.isFetching}
          onClick={() =>
            setPages((current) => [...current, eventPage[eventPage.length - 1]!.sequence])
          }
        >
          {interfaceCopy('下一页')}
        </Button>
      </nav>
      {(memory.error || facts.error || members.error || events.error) && (
        <p role="alert">{interfaceCopy('部分历史内容读取失败，请刷新重试。')}</p>
      )}
    </main>
  );
}
