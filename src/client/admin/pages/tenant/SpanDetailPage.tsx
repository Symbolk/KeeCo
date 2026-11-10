import { Typography } from '@keeco/components/basic';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useGatewayRequestTrace } from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProDetail } from '@keeco/components/advanced/DataProDetail';
import { TraceSpanDetail } from './GatewayRequestTracesPage';
import { traceListReturnPath, spanDetailPath, traceDetailPath } from './gatewayRequestNavigation';
import { rebaseAdminHref, useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

export default function SpanDetailPage() {
  const { tid: tenantId, request: requestId, span: spanId } = useAdminRouteQuery();

  const location = useLocation();
  const requestPath = rebaseAdminHref(
    traceDetailPath(tenantId, requestId, { spanId }),
    location.pathname
  );
  const requestTraceQuery = useGatewayRequestTrace(requestId, {
    enabled: Boolean(requestId)
  });

  return (
    <ProPageContainer
      workspace={!requestTraceQuery.data?.requestId}
      surface="admin"
      className="gateway-trace-detail-page gateway-span-detail-page"
    >
      <Text type="secondary" className="gateway-trace-detail-back">
        <Link
          to={rebaseAdminHref(
            traceListReturnPath(tenantId, location.state?.traceListSearch),
            location.pathname
          )}
        >
          请求列表
        </Link>
        <span aria-hidden> / </span>
        <Link to={requestPath} state={location.state}>
          请求详情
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
        errorMessage="步骤详情加载失败"
      >
        {(trace) => {
          const span = trace.spans?.find((item) => item.spanId === spanId);
          if (!span) {
            return (
              <Navigate
                to={rebaseAdminHref(traceDetailPath(tenantId, requestId), location.pathname)}
                state={location.state}
                replace
              />
            );
          }
          return (
            <TraceSpanDetail
              tenantId={tenantId}
              requestId={requestId}
              trace={trace}
              span={span}
              spanPath={(id) =>
                rebaseAdminHref(spanDetailPath(tenantId, requestId, id), location.pathname)
              }
            />
          );
        }}
      </DataProDetail>
    </ProPageContainer>
  );
}
