import { matchRoutes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import {
  marketAgentEditorPath,
  marketWorkflowEditorPath,
  marketWorkflowsPath
} from './pages/marketRoutes';
import { router } from './routes';

describe('application routes', () => {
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

  it.each([
    ['/profile', 'profile'],
    ['/profile/token', 'profile'],
    ['/profile/model-access', 'profile'],
    ['/profile/api-keys', 'profile'],
    ['/tenant', 'management'],
    ['/center', 'management']
  ])('renders %s outside the user-home layout', (path, expectedSurface) => {
    const surfaces = matchedSurfaces(path);

    expect(surfaces).toContain(expectedSurface);
    expect(surfaces).not.toContain('app');
  });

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
    ['/profile/channels', '/settings?section=channels'],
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
