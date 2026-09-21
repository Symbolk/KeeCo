import { describe, expect, it } from 'vitest';
import type { CollaboratorView } from '@tlaic/shared/api';
import { listVisibleCollaborators } from './collaborationSideRail';

function member(
  type: CollaboratorView['principal']['type'],
  id: string,
  name: string,
  overrides: Partial<CollaboratorView> = {}
): CollaboratorView {
  return {
    collaborationId: 'collaboration-1',
    principal: { type, id },
    displayName: name,
    role: 'contributor',
    scope: 'collaboration',
    scopeId: '',
    status: 'active',
    addedBy: { type: 'human', id: 'me' },
    reason: '',
    joinedAt: '2026-08-29T00:00:00Z',
    ...overrides
  };
}

describe('listVisibleCollaborators', () => {
  it('lets any active collaboration-scoped human remove other humans and agents', () => {
    const visible = listVisibleCollaborators({
      collaborators: [
        member('human', 'me', '我'),
        member('human', 'owner', '发起人', { role: 'owner' }),
        member('agent', 'agent-1', '助手'),
        member('human', 'invited', '待加入同事', { status: 'invited' })
      ],
      participantNames: [],
      agentNamesById: new Map(),
      humanCollaboratorName: '我',
      currentUserId: 'me'
    });
    expect(visible.find((item) => item.id === 'human:owner')?.removable).toBe(true);
    expect(visible.find((item) => item.id === 'agent:agent-1')?.removable).toBe(true);
    expect(visible.find((item) => item.id === 'human:invited')?.pending).toBe(true);
    expect(visible.find((item) => item.id === 'human:me')?.removable).toBe(false);
    expect(visible.some((item) => item.name === 'KeeCo')).toBe(false);
  });

  it('does not list the platform identity from membership or historical participant names', () => {
    const visible = listVisibleCollaborators({
      collaborators: undefined,
      participantNames: ['KeeCo', '检索助手'],
      agentNamesById: new Map(),
      humanCollaboratorName: '我'
    });
    expect(visible.map((item) => item.name)).toEqual(['我', '检索助手']);
  });

  it('does not let task-scoped members manage collaboration membership', () => {
    const visible = listVisibleCollaborators({
      collaborators: [
        member('human', 'me', '我', { role: 'coordinator', scope: 'task', scopeId: 'task-1' }),
        member('agent', 'agent-1', '助手')
      ],
      participantNames: [],
      agentNamesById: new Map(),
      humanCollaboratorName: '我',
      currentUserId: 'me'
    });
    expect(visible.find((item) => item.id === 'agent:agent-1')?.removable).toBe(false);
  });
});
