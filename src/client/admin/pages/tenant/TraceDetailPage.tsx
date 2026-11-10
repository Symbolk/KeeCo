import { Typography } from '@keeco/components/basic';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useGatewayRequestTrace } from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProDetail } from '@keeco/components/advanced/DataProDetail';
import { TraceDetail } from './GatewayRequestTracesPage';
import { spanDetailPath, traceListReturnPath } from './gatewayRequestNavigation';
import { rebaseAdminHref, useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

export default function TraceDetailPage() {
  const navigate = useNavigate();
  const { tid: tenantId, request: requestId } = useAdminRouteQuery();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const monitorParams = new URLSearchParams(
    typeof location.state?.sessionMonitorSearch === 'string'
      ? location.state.sessionMonitorSearch
      : ''
  );
  monitorParams.set('tid', tenantId);
  if (location.state?.sessionMonitor)
    monitorParams.set('session', String(location.state.sessionMonitor));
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
          state={
            location.state?.monitorRunList
              ? { monitorRunList: location.state.monitorRunList }
              : undefined
          }
          to={
            location.state?.sessionMonitor
              ? rebaseAdminHref('/tenant/session-monitor?' + monitorParams, location.pathname)
              : rebaseAdminHref(
                  traceListReturnPath(tenantId, location.state?.traceListSearch),
                  location.pathname
                )
          }
        >
          {location.state?.sessionMonitor ? '返回会话执行过程' : '返回请求列表'}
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
            {sessionId && sessionId !== location.state?.sessionMonitor && (
              <Link
                to={rebaseAdminHref(
                  '/tenant/session-monitor?' +
                    new URLSearchParams({ tid: tenantId, session: sessionId }),
                  location.pathname
                )}
              >
                查看会话执行过程
              </Link>
            )}
            <TraceDetail
              fromMonitor={Boolean(location.state?.sessionMonitor)}
              tenantId={tenantId}
              trace={trace}
              selectedSpanId={selectedSpanId}
              onSelectSpan={handleSelectSpan}
              onOpenSpan={(spanId) => {
                navigate(
                  rebaseAdminHref(spanDetailPath(tenantId, requestId, spanId), location.pathname),
                  { state: location.state }
                );
              }}
            />
          </>
        )}
      </DataProDetail>
    </ProPageContainer>
  );
}
