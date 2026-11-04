import { matchRoutes, type RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import {
  marketAgentEditorPath,
  marketWorkflowEditorPath,
  marketWorkflowsPath
} from './pages/marketRoutes';
import { buildRouterRoutes, router } from './routes';
import { managementWindowRoutes } from './workspace/managementWindowRoutes';
import { SettingsCenter } from './settings/SettingsCenter';
import { resolveManagementRoute } from '../shared/menu/resolve';

describe('application routes', () => {
  it('keeps the legacy source-import link inside the agent route in both shells', () => {
    for (const routes of [buildRouterRoutes(true), buildRouterRoutes(false)]) {
      const legacy = matchRoutes(routes, '/tenant/agent/sorcestudio')?.at(-1)?.route.element as {
        props?: { to?: string };
      };
      const destination = legacy.props?.to;
      expect(destination).toBe('/tenant/agent/source-studio');
      expect(matchRoutes(routes, destination!)?.at(-1)?.route.element).toBeTruthy();
    }
  });
  it.each(['/profile/memory', '/profile/experiences', '/profile/materials'])(
    'redirects retired memory page %s to the single memory application in every shell',
    (path) => {
      for (const routes of [
        buildRouterRoutes(true),
        buildRouterRoutes(false),
        managementWindowRoutes
      ]) {
        const element = matchRoutes(routes, path)?.at(-1)?.route.element as {
          props?: { to?: string; replace?: boolean };
        };
        expect(element.props).toMatchObject({ to: '/memory/personal', replace: true });
      }
      expect(resolveManagementRoute(path)?.pageId).toBe('overview');
    }
  );
  it('opens the unified store directly without redirecting to legacy plugins', () => {
    const root = matchRoutes(router.routes, '/market?view=explore')?.at(-1)?.route.element as {
      type?: unknown;
      props?: { to?: string; replace?: boolean };
    };
    expect(root).toBeTruthy();
    expect(root.props?.to).toBeUndefined();
  });
  it('redirects the retired GenUI catalog to settings', () => {
    const element = matchRoutes(router.routes, '/market/genui')?.at(-1)?.route.element as {
      props: { to: string; replace: boolean };
    };
    expect(element.props).toMatchObject({ to: '/settings', replace: true });
  });
  function matchedSurfaces(path: string) {
    return (
      matchRoutes(router.routes, path)
        ?.map((match) => (match.route.handle as { surface?: string } | undefined)?.surface)
        .filter(Boolean) ?? []
    );
  }

  it('registers the workflow marketplace route', () => {
    const matches = matchRoutes(router.routes, marketWorkflowsPath);

    expect(matches?.some((match) => match.route.path === marketWorkflowsPath)).toBe(true);
  });

  it.each([marketAgentEditorPath, marketWorkflowEditorPath])(
    'keeps the shared authoring route %s in the user surface',
    (path) => {
      const matches = matchRoutes(router.routes, path);

      expect(matches?.some((match) => match.route.path === path)).toBe(true);
      expect(matchedSurfaces(path)).toContain('app');
      expect(matchedSurfaces(path)).not.toContain('management');
    }
  );

  it('registers the knowledge hub route', () => {
    const matches = matchRoutes(router.routes, '/knowledge');

    expect(matches?.some((match) => match.route.path === '/knowledge')).toBe(true);
  });

  it('registers the global settings page route', () => {
    const matches = matchRoutes(router.routes, '/settings');

    expect(matches?.some((match) => match.route.path === '/settings')).toBe(true);
  });

  it('does not expose a standalone Office workspace', () => {
    expect(matchRoutes(router.routes, '/office')).toBeNull();
  });

  it.each([
    '/automations/create',
    '/automations/create/template/daily-brief',
    '/automations/create/session/collaboration-1'
  ])('keeps the legacy automation conversation route %s as a redirect', (path) => {
    const matches = matchRoutes(router.routes, path);

    expect(matches?.some((match) => match.route.path === '/automations/create/*')).toBe(true);
  });

  it.each(['/?purpose=conversion', '/?purpose=automation', '/?purpose=conversion&cid=collab-1'])(
    'uses the root collaboration route for %s',
    (path) => {
      const matches = matchRoutes(router.routes, path);

      expect(matches?.some((match) => match.route.path === '/')).toBe(true);
    }
  );

  // 2026-10-01 freeze review: the /assistant route itself is deleted with the
  // assistant module (only /agent keeps a redirect); old deep links must not
  // match any app route.

  it.each(['/assistant', '/assistant/session-1'])(
    'leaves the retired assistant entry %s unrouted',
    (path) => {
      expect(matchRoutes(router.routes, path)).toBeNull();
    }
  );

  it('keeps /desktop as a direct alias of the desktop home', () => {
    const matches = matchRoutes(router.routes, '/desktop');

    expect(matches?.some((match) => match.route.path === '/desktop')).toBe(true);
    expect(matchedSurfaces('/desktop')).toContain('app');
  });

  it('keeps bare / in the desktop app surface', () => {
    const matches = matchRoutes(router.routes, '/');

    expect(matches?.some((match) => match.route.path === '/')).toBe(true);
    expect(matchedSurfaces('/')).toContain('app');
  });

  it('keeps the collaboration entry at /agent untouched', () => {
    const matches = matchRoutes(router.routes, '/agent');

    expect(matches?.some((match) => match.route.path === '/agent')).toBe(true);
    expect(matchedSurfaces('/agent')).toContain('app');
  });

  // 迁移期展示模式（2026-09-30 设计方案 §8.3）：classic 保留旧管理站整页
  // 外壳；desktop 宿主把 /center、/tenant、/profile 挂进桌面窗口路由表。
  it.each([
    ['/tenant', 'management'],
    ['/center', 'management']
  ])('classic mode renders %s outside the user-home layout', (path, expectedSurface) => {
    const routes = buildRouterRoutes(false);
    const surfaces =
      matchRoutes(routes, path)
        ?.map((match) => (match.route.handle as { surface?: string } | undefined)?.surface)
        .filter(Boolean) ?? [];

    expect(surfaces).toContain(expectedSurface);
    expect(surfaces).not.toContain('app');
  });

  it.each([true, false])('keeps account settings in the app navigation in host mode %s', (mode) => {
    for (const path of [
      '/profile',
      '/profile/model-access',
      '/profile/api-keys',
      '/profile/connections'
    ]) {
      const matches = matchRoutes(buildRouterRoutes(mode), path);
      expect(matches?.some((match) => match.route.handle?.surface === 'app')).toBe(true);
    }
  });

  it('desktop host keeps the legacy management surface out of the top-level table', () => {
    const routes = buildRouterRoutes(true);
    const surfaces = (path: string) =>
      matchRoutes(routes, path)
        ?.map((match) => (match.route.handle as { surface?: string } | undefined)?.surface)
        .filter(Boolean) ?? [];

    for (const path of ['/tenant', '/center', '/profile', '/profile/token']) {
      expect(surfaces(path), path).toContain('app');
      expect(surfaces(path), path).not.toContain('management');
      expect(surfaces(path), path).not.toContain('profile');
    }
  });

  it('desktop host mounts management windows inside the desktop workspace', () => {
    const routes = buildRouterRoutes(true);
    // /assistant、/session 同样标记 surface: 'app'；桌面宿主是其中最后一个。
    const desktopRoute = routes[0]?.children
      ?.filter((route) => (route.handle as { surface?: string } | undefined)?.surface === 'app')
      .at(-1);
    const windowRoutes = (
      desktopRoute?.element as {
        props?: {
          routes?: Array<{
            path?: string;
            element?: { props?: { to?: string; replace?: boolean } };
          }>;
        };
      }
    )?.props?.routes;

    expect(windowRoutes).toBeDefined();
    const windowPaths = new Set(windowRoutes?.map((route) => route.path));
    for (const path of ['/applications', '/center', '/tenant', '/forbidden']) {
      expect(windowPaths.has(path), path).toBe(true);
    }
    expect(
      windowRoutes?.find((route) => route.path === '/applications')?.element?.props
    ).toMatchObject({
      to: '/',
      replace: true
    });
  });

  it.each([true, false])(
    'shares one settings layout across every category (desktop=%s)',
    (desktop) => {
      const host = buildRouterRoutes(desktop)[0].children?.find(
        (route) => (route.handle as { surface?: string } | undefined)?.surface === 'app'
      );
      const routes = (host?.element as { props: { routes: RouteObject[] } }).props.routes;
      const layoutFor = (path: string) =>
        matchRoutes(routes, path)?.find(
          ({ route }) => (route.element as { type?: unknown })?.type === SettingsCenter
        )?.route.element;
      const layout = layoutFor('/settings');
      expect(layout).toBeTruthy();
      for (const path of [
        '/settings/companion',
        '/notifications',
        '/profile',
        '/profile/connections',
        '/profile/devices',
        '/profile/model-access'
      ]) {
        expect(layoutFor(path), path).toBe(layout);
      }
      for (const path of ['/memory/personal', '/knowledge'])
        expect(layoutFor(path), path).toBeUndefined();
    }
  );

  it('leaves /docs to the independently served documentation site', () => {
    expect(matchRoutes(router.routes, '/docs')).toBeNull();
    expect(matchRoutes(router.routes, '/docs/app/models')).toBeNull();
  });

  it('keeps global settings in the user-home layout', () => {
    expect(matchedSurfaces('/settings')).toContain('app');
  });

  it('keeps the notification center in the user-home layout', () => {
    expect(matchedSurfaces('/notifications')).toContain('app');
  });

  it.each([
    ['/profile/models', '/profile'],
    ['/profile/channels', '/settings'],
    ['/profile/security', '/settings?section=account'],
    ['/profile/notifications', '/notifications']
  ])('keeps a compatible redirect for retired personal-center route %s', (path, target) => {
    const matches = matchRoutes(router.routes, path);
    const element = matches?.at(-1)?.route.element as {
      props?: { to?: string; replace?: boolean };
    };

    expect(element.props?.to).toBe(target);
    expect(element.props?.replace).toBe(true);
  });
});
