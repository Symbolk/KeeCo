import { Typography } from '@keeco/components/basic';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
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
  const selectedSpanId = searchParams.get('spanId')?.trim() || undefined;

  const requestTraceQuery = useGatewayRequestTrace(requestId, {
    enabled: Boolean(requestId)
  });

  const handleSelectSpan = (spanId: string) => {
    setSearchParams(spanId ? { spanId } : {}, { replace: true });
  };

  return (
    <ProPageContainer
      workspace={!requestTraceQuery.data?.requestId}
      surface="admin"
      className="gateway-trace-detail-page"
    >
      <Text type="secondary" className="gateway-trace-detail-back">
        <Link to={gatewayRequestTracesPath(tenantId)}>返回链路列表</Link>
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
          <TraceDetail
            tenantId={tenantId}
            trace={trace}
            selectedSpanId={selectedSpanId}
            onSelectSpan={handleSelectSpan}
            onOpenSpan={(spanId) => {
              navigate(spanDetailPath(tenantId, requestId, spanId));
            }}
          />
        )}
      </DataProDetail>
    </ProPageContainer>
  );
}
