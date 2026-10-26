import { describe, expect, it } from 'vitest';
import type { AvailableAgentGrant } from '@keeco/shared/api';
import {
  agentMatchesKeyword,
  presentAgentAuthorization,
  presentAgentEnvironmentStatus,
  presentAgentInspectionStatus,
  presentAgentReleaseStatus,
  presentAgentSourceKind
} from './agentCatalogPresentation';

describe('agentCatalogPresentation', () => {
  it('maps source / inspection / environment labels', () => {
    expect(presentAgentSourceKind('oci')).toBe('OCI 镜像（已停用）');
    expect(presentAgentInspectionStatus('passed')).toEqual({
      label: '检查通过',
      color: 'success'
    });
    expect(presentAgentEnvironmentStatus('needs_resolution')).toEqual({
      label: '待完善',
      color: 'warning'
    });
    expect(presentAgentInspectionStatus('risk_accepted')).toEqual({
      label: '风险已接受',
      color: 'warning'
    });
    expect(presentAgentReleaseStatus('stable')).toEqual({
      label: '稳定版已发布',
      color: 'success'
    });
  });

  it('presents grant authorization with visibility detail', () => {
    expect(presentAgentAuthorization('agent-a', undefined)).toEqual({ label: '未授权' });
    const grant = {
      grant: {
        grantId: 'g1',
        tenantId: 't1',
        agentId: 'agent-a',
        currentReleaseId: 'r1',
        ownerUserId: 'u1',
        displayName: '助手',
        status: 'enabled',
        visibility: { scope: 'tenant', userIds: [] },
        pinned: false,
        grantedAt: '2026-01-01T00:00:00Z',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
      },
      release: {
        releaseId: 'r1',
        agentId: 'agent-a',
        revisionId: 'rev-1',
        revisionDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        key: 'office-assistant',
        name: '助手',
        description: '',
        tags: [],
        channel: 'stable',
        plugins: [],
        surfaces: [],
        sandbox: false,
        status: 'published',
        publishedAt: '2026-01-01T00:00:00Z'
      }
    } satisfies AvailableAgentGrant;
    expect(presentAgentAuthorization('agent-a', [grant])).toEqual({
      label: '已授权',
      color: 'success',
      detail: '全员可见'
    });
  });

  it('filters agents by keyword across name description and source', () => {
    expect(
      agentMatchesKeyword(
        {
          id: 'a1',
          name: 'KeeCo 办公助手',
          description: '办公场景',
          version: 1,
          sourceKind: 'native'
        },
        '办公'
      )
    ).toBe(true);
    expect(
      agentMatchesKeyword(
        { id: 'a1', name: 'Redis', description: '', version: 1, sourceKind: 'oci' },
        'git'
      )
    ).toBe(false);
    expect(
      agentMatchesKeyword(
        { id: 'a1', name: 'Redis', description: '', version: 1, sourceKind: 'oci' },
        'oci'
      )
    ).toBe(true);
  });
});
