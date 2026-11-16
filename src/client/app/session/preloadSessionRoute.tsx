import { use, type ComponentType } from 'react';

function routeModule(load: () => Promise<{ default: ComponentType }>) {
  let loaded: ComponentType | undefined;
  let loading: Promise<ComponentType> | undefined;
  function loadPage() {
    return (loading ??= load().then((module) => (loaded = module.default)));
  }
  return {
    Component() {
      const Page = loaded ?? use(loadPage());
      return <Page />;
    },
    async preload() {
      try {
        await loadPage();
      } catch (error) {
        loading = undefined;
        throw error;
      }
    }
  };
}

export const appLayoutRoute = routeModule(() => import('../shells/AppLayout'));
export const sessionLayoutRoute = routeModule(() => import('./SessionLayout'));
export const sessionPageRoute = routeModule(() => import('./SessionPage'));

// The route loader keeps the current page visible until the destination can
// render synchronously, including the nested layouts of the workspace surface.
export async function preloadSessionRoute(): Promise<null> {
  await Promise.all([
    appLayoutRoute.preload(),
    sessionLayoutRoute.preload(),
    sessionPageRoute.preload()
  ]);
  return null;
}
