import { describe, expect, it } from 'vitest';
import {
  automationConversationPath,
  automationTemplates as templates
} from '@keeco/plugins/builtin/automation/client/automationTemplates';
import { formatFrequency } from '@keeco/plugins/builtin/automation/client/automationTaskModel';

describe('automation center', () => {
  it('provides three conversation-oriented suggestions', () => {
    expect(templates).toHaveLength(3);
    expect(templates.map((template) => template.id)).toEqual([
      'daily-brief',
      'weekly-review',
      'follow-up-monitor'
    ]);
  });

  it('uses one purpose-only path for conversation creation', () => {
    expect(automationConversationPath()).toBe('/?purpose=automation');
    expect(automationConversationPath()).not.toContain('template');
  });

  it('formats the supported simple schedules', () => {
    expect(formatFrequency({ kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] })).toBe(
      '工作日 09:00'
    );
    expect(formatFrequency({ kind: 'weekly', time: '17:00', weekdays: [5] })).toBe('每周五 17:00');
    expect(
      formatFrequency({ kind: 'once', time: '09:00', runAt: '2030-01-02T01:00:00.000Z' })
    ).toContain('2030-01-02');
  });
});
