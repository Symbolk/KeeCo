import { authSubjectId } from '@keeco/shared/auth/subject';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, ProductStatus } from '@keeco/components/basic';
import { queryErrorPresentation } from '@keeco/components/basic/QueryState';
import { ApiError } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { HomeAttentionCard } from '../desktop/HomeAttentionCard';
import { useSessionAttention } from '../desktop/useSessionAttention';
import { useHomeRefresh } from '../desktop/useHomeRefresh';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import '../desktop/HomeOverview.css';

export function PendingAuthorizations({ active }: { active: boolean }) {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const identity = `${authSubjectId(user)}:${user?.tenantId}:${user?.id}`;
  const inMobileApp = hasMobileNativeCarrier();
  const enabled = active && status === 'authenticated' && !inMobileApp;
  const client = useQueryClient();
  const pending = useSessionAttention(identity, enabled);
  useHomeRefresh(identity, enabled);
  const denied =
    status !== 'authenticated' ||
    (pending.error instanceof ApiError && [401, 403, 404].includes(pending.error.status));
  const rows = denied
    ? []
    : (pending.data?.pages.flatMap((page) => page.todos).filter((todo) => todo.approval) ?? []);
  const incomplete = pending.data?.pages.some((page) => page.failed > 0 || page.truncated);
  const refresh = async () => {
    window.dispatchEvent(new Event('keeco:authorizations-changed'));
    await client.invalidateQueries({ queryKey: ['home-dashboard', identity, 'pending'] });
  };
  if (inMobileApp && status === 'authenticated')
    return (
      <section className="authorization-pending" aria-label={interfaceCopy('等待我决定')}>
        <p>{interfaceCopy('请在发起请求的会话中确认。')}</p>
        <Link to="/">{interfaceCopy('最近会话')}</Link>
      </section>
    );
  return (
    <section className="authorization-pending" aria-label={interfaceCopy('等待我决定')}>
      <div className="authorization-pending-actions">
        <Button
          type="text"
          disabled={pending.isFetching || !enabled}
          onClick={() => void pending.refetch()}
        >
          {interfaceCopy('刷新')}
        </Button>
      </div>
      {pending.error && (
        <ProductStatus
          domain="load"
          value="failed"
          layout="section"
          description={
            pending.error instanceof ApiError
              ? queryErrorPresentation(pending.error).description
              : interfaceCopy('授权请求暂时无法读取，请重试。')
          }
          actions={
            <Button type="text" onClick={() => void pending.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      {status !== 'authenticated' && (
        <ProductStatus
          domain="capability"
          value="authorization"
          layout="section"
          description={interfaceCopy('请先登录后查看授权请求。')}
        />
      )}
      {enabled && pending.isPending && (
        <ProductStatus domain="load" value="loading" layout="section" />
      )}
      {rows.map((todo) => (
        <HomeAttentionCard
          key={`${todo.sessionId}:${todo.itemId}`}
          todo={todo}
          onChanged={refresh}
        />
      ))}
      {!denied && incomplete && (
        <ProductStatus
          domain="load"
          value="failed"
          layout="section"
          description={interfaceCopy('部分会话的授权请求未能读取，请重试。')}
          actions={
            <Button
              type="text"
              disabled={pending.isFetching}
              onClick={() => void pending.refetch()}
            >
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      {!denied && pending.hasNextPage && (
        <Button
          type="text"
          disabled={pending.isFetching}
          onClick={() => void pending.fetchNextPage()}
        >
          {interfaceCopy(pending.isFetching ? '读取中' : '继续读取')}
        </Button>
      )}
      {!denied &&
        pending.data &&
        !pending.isFetching &&
        !pending.error &&
        !incomplete &&
        !pending.hasNextPage &&
        !rows.length && (
          <ProductStatus
            domain="load"
            value="empty"
            layout="section"
            title={interfaceCopy('没有待审批事项')}
          />
        )}
    </section>
  );
}
