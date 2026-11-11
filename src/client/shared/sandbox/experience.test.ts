import { describe, expect, it } from 'vitest';
import {
  appWorkspacePath,
  mapObservationUnifiedStatus,
  presentationContractFor,
  resolveBrowserWebSocketUrl,
  resolveExperienceSurfaces,
  resolveServiceRouteTarget,
  tryResolveExperienceSurfaces,
  tryResolveServiceRouteStreamTarget,
  tryResolveServiceRouteTarget
} from './experience';

describe('experience presentation contract', () => {
  it('resolves every closed surface kind through ServiceRoute identity', () => {
    const kinds = ['chat', 'workspace', 'api', 'files', 'terminal', 'logs', 'metrics'] as const;
    for (const kind of kinds) {
      const resolution = resolveExperienceSurfaces('install-1', [
        {
          id: kind,
          kind,
          title: kind,
          serviceName: `${kind}-svc`,
          path: `/${kind}`
        }
      ]);
      expect(resolution.primary.kind).toBe(kind);
      expect(resolution.primary.serviceName).toBe(`${kind}-svc`);
      expect(resolution.primary.servicePath).toBe(`/${kind}`);
      expect(resolution.primary.presentation).toBe(presentationContractFor(kind));
      expect(resolution.workspacePath).toBe(`/workspace?installation=install-1&surface=${kind}`);
    }
  });

  it('treats service paths as opaque agent data instead of product identities', () => {
    const result = tryResolveExperienceSurfaces('install-1', [
      {
        id: 'ui',
        kind: 'workspace',
        title: '工作区',
        serviceName: 'webui',
        path: '/claw'
      }
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.active.servicePath).toBe('/claw');
    }
  });

  it('rejects absolute http(s) surface paths', () => {
    const result = tryResolveExperienceSurfaces('install-1', [
      {
        id: 'ui',
        kind: 'workspace',
        title: '工作区',
        serviceName: 'webui',
        path: 'https://evil.example/embed'
      }
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('absolute_surface_path_forbidden');
    }
  });

  it('allows platform-native chat without inventing a ServiceRoute', () => {
    const result = tryResolveExperienceSurfaces('install-1', [
      {
        id: 'chat',
        kind: 'chat',
        title: '对话',
        serviceName: '',
        path: '/'
      }
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.active.serviceName).toBe('');
      expect(result.value.active.presentation).toBe('chat_panel');
    }
  });

  it('does not silently fall back when preferred surface is missing', () => {
    const result = tryResolveExperienceSurfaces(
      'install-1',
      [
        {
          id: 'ui',
          kind: 'workspace',
          title: '工作区',
          serviceName: 'webui',
          path: '/app'
        },
        {
          id: 'logs',
          kind: 'logs',
          title: '日志',
          serviceName: 'logs',
          path: '/logs'
        }
      ],
      'missing-surface'
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('preferred_surface_missing');
    }
  });

  it('rejects product SPA constants as employee navigation targets', () => {
    expect(appWorkspacePath('abc')).toBe('/workspace?installation=abc');
    expect(() => appWorkspacePath('')).toThrow(/installationId/);
  });

  it('keeps succeeded as a completion observation status', () => {
    expect(mapObservationUnifiedStatus('succeeded')).toBe('succeeded');
    expect(mapObservationUnifiedStatus('running')).toBe('running');
  });

  it('composes ServiceRoute launch targets without absolute URL injection', () => {
    const surface = resolveExperienceSurfaces('install-1', [
      {
        id: 'ui',
        kind: 'workspace',
        title: '工作区',
        serviceName: 'webui',
        path: '/sophclaw/webui'
      }
    ]).primary;
    expect(
      resolveServiceRouteTarget({
        launchTargetUrl: '/instances/abc/',
        surface
      })
    ).toEqual({
      stableUrl: '/instances/abc/',
      embeddedUrl: '/instances/abc/sophclaw/webui'
    });
  });

  it('rejects composing when launch target is missing', () => {
    const surface = resolveExperienceSurfaces('install-1', [
      {
        id: 'api',
        kind: 'api',
        title: 'API',
        serviceName: 'gateway',
        path: '/v1'
      }
    ]).primary;
    const result = tryResolveServiceRouteTarget({ launchTargetUrl: '', surface });
    expect(result.ok).toBe(false);
  });

  it('rejects absolute, network, encoded, query and hash ServiceRoute escapes', () => {
    const surface = resolveExperienceSurfaces('install-1', [
      {
        id: 'ui',
        kind: 'workspace',
        title: '工作区',
        serviceName: 'webui',
        path: '/app'
      }
    ]).primary;
    for (const launchTargetUrl of [
      'https://evil.example/instances/x/',
      '//evil.example/instances/x/',
      '/instances/x/?q=1',
      '/instances/x/#h',
      '/instances/x/%2e%2e/admin',
      '/instances/x/\\evil'
    ]) {
      const result = tryResolveServiceRouteTarget({ launchTargetUrl, surface });
      expect(result.ok).toBe(false);
    }
    for (const path of ['/%2e%2e/secret', '/a?x=1', '/a#h', '//host', 'https://x/', '/a/../b']) {
      const result = tryResolveExperienceSurfaces('install-1', [
        {
          id: 'ui',
          kind: 'workspace',
          title: '工作区',
          serviceName: 'webui',
          path
        }
      ]);
      expect(result.ok).toBe(false);
    }
  });

  it('keeps stream targets relative and builds ws/wss only at browser origin', () => {
    const surface = resolveExperienceSurfaces('install-1', [
      {
        id: 'logs',
        kind: 'logs',
        title: '日志',
        serviceName: 'logs',
        path: '/logs'
      }
    ]).primary;
    const stream = tryResolveServiceRouteStreamTarget({
      launchTargetUrl: '/instances/rt-1/',
      surface
    });
    expect(stream.ok).toBe(true);
    if (!stream.ok) throw new Error(stream.message);
    expect(stream.value.streamPath).toBe('/instances/rt-1/logs');
    expect(stream.value.streamPath).not.toMatch(/workspace\.invalid/);
    expect(JSON.stringify(stream.value)).not.toMatch(/wss?:\/\//);
    expect(resolveBrowserWebSocketUrl(stream.value.streamPath, 'https://tenant.example')).toBe(
      'wss://tenant.example/instances/rt-1/logs'
    );
    expect(resolveBrowserWebSocketUrl(stream.value.streamPath, 'http://localhost:5174')).toBe(
      'ws://localhost:5174/instances/rt-1/logs'
    );
    expect(
      resolveBrowserWebSocketUrl('https://evil.example/x', 'https://tenant.example')
    ).toBeNull();
    expect(resolveBrowserWebSocketUrl('//evil.example/x', 'https://tenant.example')).toBeNull();
  });

  it('keeps WebSocket readiness outside ExperienceSpec presentation contracts', () => {
    for (const kind of [
      'chat',
      'workspace',
      'api',
      'files',
      'terminal',
      'logs',
      'metrics'
    ] as const) {
      expect(presentationContractFor(kind)).not.toMatch(/websocket/i);
    }
  });
});
