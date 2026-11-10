import { Typography } from '@keeco/components/basic';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useGatewayRequestTrace } from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProDetail } from '@keeco/components/advanced/DataProDetail';
import { TraceDetail } from './GatewayRequestTracesPage';
import { gatewayRequestTracesPath, spanDetailPath } from './gatewayRequestNavigation';
import { useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

export default function TraceDetailPage() {
  const navigate = useNavigate();
  const { tid: tenantId, request: requestId } = useAdminRouteQuery();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const back = new URLSearchParams(
    typeof location.state?.traceListSearch === 'string' ? location.state.traceListSearch : ''
  );
  back.set('tid', tenantId);
  const selectedSpanId = searchParams.get('spanId')?.trim() || undefined;

  const requestTraceQuery = useGatewayRequestTrace(requestId, {
    enabled: Boolean(requestId)
  });

  const snapshot = requestTraceQuery.data?.requestSnapshot;
  const sessionId =
    snapshot &&
    typeof snapshot === 'object' &&
    !Array.isArray(snapshot) &&
    typeof snapshot.sessionId === 'string'
      ? snapshot.sessionId
      : undefined;
  const handleSelectSpan = (spanId: string) => {
    const next = new URLSearchParams(searchParams);
    if (spanId) next.set('spanId', spanId);
    else next.delete('spanId');
    setSearchParams(next, { replace: true, state: location.state });
  };

  return (
    <ProPageContainer
      workspace={!requestTraceQuery.data?.requestId}
      surface="admin"
      className="gateway-trace-detail-page"
    >
      <Text type="secondary" className="gateway-trace-detail-back">
        <Link
          to={
            location.state?.sessionMonitor
              ? '/tenant/session-monitor?' +
                new URLSearchParams({
                  tid: tenantId,
                  session: String(location.state.sessionMonitor)
                })
              : gatewayRequestTracesPath(tenantId).split('?')[0] + '?' + back
          }
        >
          {location.state?.sessionMonitor ? '返回会话执行过程' : '返回链路列表'}
        </Link>
      </Text>

      <DataProDetail
        stateLayout="fill"
        isLoading={requestTraceQuery.isLoading}
        error={requestTraceQuery.error}
        data={requestTraceQuery.data}
        isEmpty={(trace) => !trace.requestId}
        onRetry={() => {
          void requestTraceQuery.refetch();
        }}
        emptyDescription="未找到请求记录"
        errorMessage="请求详情加载失败"
      >
        {(trace) => (
          <>
            {sessionId && (
              <Link
                to={
                  '/tenant/session-monitor?' +
                  new URLSearchParams({ tid: tenantId, session: sessionId })
                }
              >
                查看会话执行过程
              </Link>
            )}
            <TraceDetail
              tenantId={tenantId}
              trace={trace}
              selectedSpanId={selectedSpanId}
              onSelectSpan={handleSelectSpan}
              onOpenSpan={(spanId) => {
                navigate(spanDetailPath(tenantId, requestId, spanId));
              }}
            />
          </>
        )}
      </DataProDetail>
    </ProPageContainer>
  );
}
