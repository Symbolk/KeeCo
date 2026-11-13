import { authSubjectId } from '@keeco/shared/auth/subject';
import { useContext } from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { AuthContext } from '../../shared/auth/AuthContext';
import { apiGet } from '../../shared/api/client';
import type { ExecutionPluginCatalogItemView } from '../../shared/api/types';
import { queryKeys } from '../../shared/hooks/queryKeys';
import { marketDetailOrigin } from '@keeco/components/advanced/market/MarketDetailBack';
import { useRemoteSession } from './SessionAccess';

/** Current catalog navigation only; the visible name remains the call's saved provider. */
export function toolPluginHref(identity: string, items: ExecutionPluginCatalogItemView[]) {
  const matches = items.filter((item) => item.abilities.some((ability) => ability.id === identity));
  const destinations = new Set(
    matches.map((item) => {
      const product = item.cordisDocument?.product;
      return product?.packageKey && product.sourceNamespace
        ? `/market/plugins?search=${encodeURIComponent(item.name)}`
        : undefined;
    })
  );
  return destinations.size === 1 ? [...destinations][0] : undefined;
}

export function ToolPluginLink({ name, identity }: { name: string; identity: string }) {
  const auth = useContext(AuthContext);
  const client = useContext(QueryClientContext);
  const routed = useInRouterContext();
  const remote = useRemoteSession();
  // A remote session must never resolve its tools against this device's catalog.
  if (
    !client ||
    !routed ||
    remote ||
    identity.startsWith('app.') ||
    auth?.status !== 'authenticated'
  )
    return <span className="sess-tool-provider">{name}</span>;
  return (
    <CatalogLink
      name={name}
      identity={identity}
      subjectId={authSubjectId(auth.user) ?? ''}
      tenantId={auth.user?.tenantId ?? ''}
    />
  );
}

function CatalogLink({
  name,
  identity,
  subjectId,
  tenantId
}: {
  name: string;
  identity: string;
  subjectId: string;
  tenantId: string;
}) {
  const location = useLocation();
  const catalog = useQuery({
    queryKey: [...queryKeys.sessionPluginCatalog.current, tenantId, subjectId],
    queryFn: ({ signal }) =>
      apiGet<{ items: ExecutionPluginCatalogItemView[] }>('/api/v1/session-plugins', { signal }),
    staleTime: 60_000
  });
  const href = catalog.isError ? undefined : toolPluginHref(identity, catalog.data?.items ?? []);
  return href ? (
    <Link className="sess-tool-provider" to={href} state={marketDetailOrigin(location)}>
      {name}
    </Link>
  ) : (
    <span className="sess-tool-provider">{name}</span>
  );
}
