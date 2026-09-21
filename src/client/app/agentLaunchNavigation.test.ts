import { describe, expect, it } from 'vitest';
import type { AgentLaunchContext, AgentLaunchResult } from '@tlaic/shared/api';
import {
  agentLaunchPath,
  agentMentionNavigationState,
  isRegularPlatformNativeAgent,
  readAgentMentionNavigationState,
  resolveAgentLaunchDestination
} from './agentLaunchNavigation';

describe('agentLaunchNavigation', () => {
  it('builds an encoded transition route from the agent id', () => {
    expect(agentLaunchPath('tenant agent/01')).toBe('/market/agents/launch?id=tenant%20agent%2F01');
  });

  it('sends only regular platform-native chat agents directly to the collaboration home', () => {
    expect(
      isRegularPlatformNativeAgent({
        launchMode: 'internal_route',
        launchRoute: '/agent',
        runtimeProvider: 'builtin_page',
        runtimeClass: 'internal-page'
      })
    ).toBe(true);
    expect(
      isRegularPlatformNativeAgent({
        launchMode: 'internal_route',
        launchRoute: '',
        runtimeProvider: 'builtin_page',
        runtimeClass: 'internal-page'
      })
    ).toBe(true);
    expect(
      isRegularPlatformNativeAgent({
        launchMode: 'stable_proxy',
        launchRoute: '/workspace',
        runtimeProvider: 'managed_sandbox',
        runtimeClass: 'docker-sandbox'
      })
    ).toBe(false);
    expect(
      isRegularPlatformNativeAgent({
        launchMode: 'internal_route',
        launchRoute: '/specialized-workspace',
        runtimeProvider: 'builtin_page',
        runtimeClass: 'internal-page'
      })
    ).toBe(false);
  });

  it('round-trips a validated directed-mention navigation state', () => {
    const state = agentMentionNavigationState({
      id: 'grant-report',
      name: '报告智能体',
      subtitle: '整理项目进展'
    });

    expect(readAgentMentionNavigationState(state)).toEqual({
      id: 'grant-report',
      name: '报告智能体',
      subtitle: '整理项目进展',
      avatarUrl: undefined
    });
    expect(readAgentMentionNavigationState({ mentionAgent: { id: '', name: '报告智能体' } })).toBe(
      undefined
    );
  });

  it('maps /agent launches onto the app agent page with installation id', () => {
    expect(
      resolveAgentLaunchDestination(
        launchResult({
          agentId: 'definition-id',
          installationId: 'installation-id',
          targetUrl: '/agent' as AgentLaunchResult['targetUrl'],
          routePath: '/agent' as AgentLaunchResult['routePath']
        })
      )
    ).toEqual({ kind: 'internal', to: '/agent?id=installation-id' });
  });

  it('maps /agent-runtime launches onto the grant-scoped workspace route', () => {
    expect(
      resolveAgentLaunchDestination(
        launchResult({
          installationId: 'grant-1',
          context: launchContext({
            installationId: 'grant-1',
            runtimeSessionId: 's1'
          })
        })
      )
    ).toEqual({
      kind: 'internal',
      to: expect.stringContaining('/workspace?installation=grant-1&')
    });

    const destination = resolveAgentLaunchDestination(
      launchResult({
        installationId: 'grant-1',
        context: launchContext({
          installationId: 'grant-1',
          runtimeSessionId: 's1'
        })
      })
    );
    expect(destination.kind).toBe('internal');
    if (destination.kind === 'internal') {
      expect(destination.to).toContain('/workspace?installation=grant-1&');
      expect(destination.to).toContain('runtimeSessionId=s1');
      expect(destination.to).toContain('installationId=grant-1');
    }
  });

  it('opens a platform-native release on the app Agent page', () => {
    const destination = resolveAgentLaunchDestination(
      launchResult({
        installationId: 'grant-native',
        context: launchContext({
          installationId: 'grant-native',
          executionMode: 'platform',
          runtimeSessionId: 'native-session'
        })
      })
    );
    expect(destination.kind).toBe('internal');
    if (destination.kind === 'internal') {
      expect(destination.to).toBe('/agent?id=grant-native');
    }
  });

  it('merges primitive launch context into an internal target without losing query or hash', () => {
    expect(
      resolveAgentLaunchDestination(
        launchResult({
          targetUrl: '/workspace?existing=1#panel' as AgentLaunchResult['targetUrl'],
          routePath: '/workspace?existing=1#panel' as AgentLaunchResult['routePath'],
          context: {
            ...launchContext(),
            session: 's1',
            generation: 2,
            ready: true,
            blank: '',
            ignored: { nested: true }
          } as AgentLaunchContext
        })
      )
    ).toEqual({
      kind: 'internal',
      to: expect.stringMatching(/^\/workspace\?existing=1&.*session=s1.*#panel$/)
    });
  });

  it('classifies same-origin absolute targets without converting their URL', () => {
    const target = `${window.location.origin}/claw?session=s1`;

    expect(
      resolveAgentLaunchDestination(
        launchResult({
          targetUrl: target as AgentLaunchResult['targetUrl'],
          routePath: '' as AgentLaunchResult['routePath']
        })
      )
    ).toEqual({ kind: 'same-origin', url: target });
  });

  it('surfaces the hostname for a cross-origin confirmation', () => {
    expect(
      resolveAgentLaunchDestination(
        launchResult({
          targetUrl: 'https://agent.example.com/workspace' as AgentLaunchResult['targetUrl'],
          routePath: '' as AgentLaunchResult['routePath']
        })
      )
    ).toEqual({
      kind: 'external',
      url: 'https://agent.example.com/workspace',
      host: 'agent.example.com'
    });
  });

  it('rejects missing and malformed launch targets', () => {
    expect(
      resolveAgentLaunchDestination(
        launchResult({
          targetUrl: '' as AgentLaunchResult['targetUrl'],
          routePath: '' as AgentLaunchResult['routePath']
        })
      )
    ).toEqual({ kind: 'invalid' });

    expect(
      resolveAgentLaunchDestination(
        launchResult({
          targetUrl: 'http://[::1' as AgentLaunchResult['targetUrl'],
          routePath: '' as AgentLaunchResult['routePath']
        })
      )
    ).toEqual({ kind: 'invalid' });
  });
});

function launchContext(overrides: Partial<AgentLaunchContext> = {}): AgentLaunchContext {
  return {
    targetKind: 'installation',
    installationId: 'installation-id',
    agentId: 'agent-id',
    environmentId: 'env-1',
    deploymentRevisionId: 'dr-1',
    deploymentRevisionDigest: 'dr-digest',
    runtimeRevisionId: 'rr-1',
    runtimeRevisionDigest: 'rr-digest',
    executionMode: 'sandbox',
    runtimeSessionId: 'session-1',
    conversationId: 'conv-1',
    triggerId: 'trigger-1',
    triggerKind: 'manual',
    ...overrides
  };
}

function launchResult(overrides: Partial<AgentLaunchResult> = {}): AgentLaunchResult {
  return {
    requestId: 'req-1',
    agentId: 'agent-id',
    installationId: 'installation-id',
    targetId: 'installation-id',
    targetKind: 'installation',
    launchMode: 'internal_route',
    targetUrl: '/agent-runtime',
    routePath: '/agent-runtime',
    context: launchContext(),
    status: 'ready',
    ...overrides
  };
}
