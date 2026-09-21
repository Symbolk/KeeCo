import { Navigate, useSearchParams } from 'react-router-dom';
import {
  gatewayTraceSearchParams,
  gatewayTraceStateFromSearch,
  traceDetailPath
} from './gatewayRequestNavigation';
import { tenantRoute, useAdminRouteQuery } from '../../routing';

/** Legacy `/gateway-requests` deep links → Trace Studio routes. */
export default function GatewayRequestsRedirect() {
  const { tid: tenantId } = useAdminRouteQuery();
  const [searchParams] = useSearchParams();
  const state = gatewayTraceStateFromSearch(searchParams);

  if (state.requestId) {
    return <Navigate to={traceDetailPath(tenantId, state.requestId)} replace />;
  }

  const params = gatewayTraceSearchParams({ filters: state.filters });
  const target = tenantRoute(tenantId, 'traces', Object.fromEntries(params.entries()));
  return <Navigate to={target} replace />;
}
