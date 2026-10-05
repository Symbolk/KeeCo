import { describe, expect, it } from 'vitest';
import {
  agentMentionNavigationState,
  readAgentMentionNavigationState
} from './agentLaunchNavigation';

describe('agent collaboration navigation', () => {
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
});
