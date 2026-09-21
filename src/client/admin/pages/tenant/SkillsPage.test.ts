import { describe, expect, it } from 'vitest';
import type { TenantSkillView } from '@tlaic/shared/api';
import { skillRevisionStatus } from './SkillsPage';

describe('SkillsPage 不可变 Revision 状态', () => {
  it('只把就绪且未撤销的最新 Revision 视为可执行', () => {
    expect(skillRevisionStatus(skill({ latestRevisionStatus: 'ready' }))).toBe('ready');
    expect(
      skillRevisionStatus(skill({ latestRevisionStatus: 'ready', latestRevisionRevoked: true }))
    ).toBe('revoked');
  });

  it('对待解析或尚未创建 Revision 的项目保持显式非可执行状态', () => {
    expect(skillRevisionStatus(skill({ latestRevisionStatus: 'needs_resolution' }))).toBe(
      'needs_resolution'
    );
    expect(skillRevisionStatus(skill({ latestRevisionStatus: undefined }))).toBe('not_created');
  });
});

function skill(overrides: Partial<TenantSkillView>): TenantSkillView {
  return {
    id: 'skill-skill-1',
    tenantId: 'tenant-1',
    name: '摘要技能',
    description: '闭合技能清单',
    status: 'active',
    latestRevisionId: 'skill-revision-1',
    latestRevisionNumber: 1,
    latestRevisionDigest: `sha256:${'b'.repeat(64)}`,
    latestRevisionStatus: 'ready',
    latestRevisionRevoked: false,
    createdAt: '2026-07-29T08:00:00Z',
    updatedAt: '2026-07-29T08:00:00Z',
    ...overrides
  };
}
