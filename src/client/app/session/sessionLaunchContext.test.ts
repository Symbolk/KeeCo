import { describe, expect, it } from 'vitest';
import { sessionLaunchContext } from './sessionLaunchContext';

describe('shared session launch context', () => {
  it.each(['conversion', 'automation'])('keeps %s intent as an editable draft', (purpose) => {
    expect(sessionLaunchContext(`?purpose=${purpose}`, null).launchPrompt).toBeTruthy();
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
