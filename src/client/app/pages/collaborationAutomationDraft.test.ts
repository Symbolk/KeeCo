import { describe, expect, it } from 'vitest';
import { prepareAutomationDraft } from './collaborationAutomationDraft';
import { toAutomationTaskRequest, type AutomationTask } from './automationTaskModel';

describe('automation review preparation', () => {
  it('prefills a concrete weekly schedule with the browser timezone', () => {
    const draft = prepareAutomationDraft('每周五 18:00：汇总项目风险并生成周报');
    expect(draft.frequency).toMatchObject({ kind: 'weekly', time: '18:00', weekdays: [5] });
    expect(draft.frequency?.timezone).toBeTruthy();
    expect(draft.agentId).toBeUndefined();
  });
  it.each([
    '7 个工作日内完成分析报告',
    '明天提醒我提交报告',
    '每周五汇总周报',
    '每周五 25:00 提交报告',
    '明天 09:00 和后天 10:00 提交报告',
    '2026-02-30 09:00 提交报告',
    '每周五北京时间 18:00 汇总报告'
  ])('requires completion for ambiguous input: %s', (text) => {
    const frequency = prepareAutomationDraft(text, new Date(2026, 0, 1)).frequency;
    expect(frequency).toMatchObject({ kind: 'once', time: '' });
    expect(frequency?.runAt).toBeUndefined();
  });
  it('turns an explicit local one-shot date into an instant', () => {
    const draft = prepareAutomationDraft('2030-01-02 下午 3点提醒我提交报告', new Date(2026, 0, 1));
    expect(draft.frequency?.runAt).toBe(new Date(2030, 0, 2, 15).toISOString());
  });
  it('preserves workdays in the submitted schedule', () => {
    const draft = prepareAutomationDraft('每个工作日 09:00 汇总报告');
    expect(draft.frequency).toMatchObject({ kind: 'weekly', weekdays: [1, 2, 3, 4, 5] });
    const wire = toAutomationTaskRequest({
      ...draft,
      frequency: {
        kind: 'daily',
        time: '09:00',
        weekdays: [1, 2, 3, 4, 5],
        timezone: 'Asia/Shanghai'
      }
    } as AutomationTask);
    expect(wire.schedule).toEqual({
      kind: 'weekly',
      time: '09:00',
      weekdays: [1, 2, 3, 4, 5],
      timezone: 'Asia/Shanghai'
    });
  });
});
