import { lazy, Suspense } from 'react';
import { ContentState } from '@keeco/components/basic';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { linkeeMemConnection } from '@keeco/plugins/memory/public';
const LinkeeMemWorkspace = lazy(() => import('./LinkeeMemWorkspace'));
export function memoryMarketRoute(
  location: { pathname: string },
  params: URLSearchParams,
  ownerKey: string
) {
  if (
    location.pathname === '/market/plugins' &&
    params.get('plugin') === linkeeMemConnection.serverName &&
    params.get('panel') === 'memory'
  )
    return (
      <Suspense fallback={<ContentState busy title={copy('正在读取记忆')} />}>
        <LinkeeMemWorkspace key={ownerKey} />
      </Suspense>
    );
  if (
    location.pathname === '/market/plugins' &&
    params.get('section') === linkeeMemConnection.serverName
  )
    return <PluginSurface slot="market.section" id="linkeemem.libraries" />;
  return null;
}
