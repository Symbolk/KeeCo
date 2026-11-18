import { describe, expect, it } from 'vitest';
import { sessionLaunchContext } from './sessionLaunchContext';

describe('shared session launch context', () => {
  it('keeps an explicit installation selection ahead of a legacy URL Agent alias', () => {
    const mentionAgent = {
      id: '019f0000-0000-7000-8000-000000000001',
      name: '报告智能体',
      installationId: '019f0000-0000-7000-8000-000000000002'
    };
    expect(sessionLaunchContext('?id=older-agent', { mentionAgent }).mentionAgent).toEqual(
      mentionAgent
    );
  });
  it.each(['conversion', 'automation'])('keeps %s intent as an editable draft', (purpose) => {
    expect(sessionLaunchContext(`?purpose=${purpose}`, null).launchPrompt).toBeTruthy();
  });
  it('keeps the return to automation after sending without restoring its starter text', () => {
    const state = { purpose: 'automation', sessionReturnTo: '/automations/new' };
    const id = '019f0000-0000-7000-8000-000000000003';
    expect(sessionLaunchContext('', state, id)).toEqual(state);
    expect(
      sessionLaunchContext('', { ...state, launchPrompt: '换成每周一' }, id).launchPrompt
    ).toBe('换成每周一');
  });
  it('preserves template text, selected agent and exact user launch text', () => {
    expect(
      sessionLaunchContext('?purpose=automation&id=agent', {
        initialPrompt: '每周帮我整理资料',
        retained: true
      })
    ).toMatchObject({
      launchPrompt: '每周帮我整理资料',
      mentionAgent: { id: 'agent' },
      retained: true
    });
    expect(
      sessionLaunchContext('?prompt=hello&purpose=conversion', { initialPrompt: 'template' })
        .launchPrompt
    ).toBe('hello');
    expect(sessionLaunchContext('', null)).toEqual({});
  });
});
