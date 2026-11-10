import { describe, expect, it } from 'vitest';
import { isCollaborationVisibleAgent } from './collaborationAgentCatalog';

describe('collaborationAgentCatalog', () => {
  it('keeps tenant-visible and self-owned runnable agents', () => {
    expect(
      isCollaborationVisibleAgent(
        { id: 'tenant-agent', status: 'enabled', visibilityPolicy: { scope: 'tenant' } },
        { userId: 'me' }
      )
    ).toBe(true);
    expect(
      isCollaborationVisibleAgent(
        {
          id: 'mine',
          status: 'enabled',
          ownerUserId: 'me',
          visibilityPolicy: { scope: 'private' }
        },
        { userId: 'me' }
      )
    ).toBe(true);
  });

  it('hides privately shared agents unless they are already selected', () => {
    const shared = {
      id: 'shared',
      status: 'enabled' as const,
      ownerUserId: 'other',
      visibilityPolicy: { scope: 'users' as const, userIds: ['me'] }
    };
    expect(isCollaborationVisibleAgent(shared, { userId: 'me' })).toBe(false);
    expect(
      isCollaborationVisibleAgent(shared, { userId: 'me', selectedAgentIds: new Set(['shared']) })
    ).toBe(true);
  });

  it('hides disabled agents even when tenant visible', () => {
    expect(
      isCollaborationVisibleAgent(
        {
          id: 'down',
          status: 'disabled',
          tenantStatus: 'disabled',
          visibilityPolicy: { scope: 'tenant' }
        },
        { userId: 'me' }
      )
    ).toBe(false);
  });
});
