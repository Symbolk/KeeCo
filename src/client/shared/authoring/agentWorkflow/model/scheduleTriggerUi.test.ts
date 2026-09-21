import { describe, expect, it } from 'vitest';
import { createRunnableWorkflowSpec } from './agentDraftFactory';
import {
  applySchedulesToSpec,
  buildCronExpression,
  describeSchedule,
  nextStudioScheduleTriggerId,
  parseScheduleFormStates,
  STUDIO_SCHEDULE_TRIGGER_ID
} from './scheduleTriggerUi';

const baseSpec = createRunnableWorkflowSpec({
  key: 'support-agent',
  name: '支持智能体',
  goal: '回答支持问题',
  sandbox: false,
  modelId: 'sophnet/qwen3.5-flash',
  modelCatalogId: 'K8UcMDe4FpQW',
  modelRevisionDigest: `sha256:${'a'.repeat(64)}`
});

describe('scheduleTriggerUi', () => {
  it('builds cron expressions from selection state', () => {
    expect(
      buildCronExpression({
        id: STUDIO_SCHEDULE_TRIGGER_ID,
        frequency: 'hourly',
        minute: 15,
        hour: 9,
        weekday: 1,
        monthDay: 1,
        timezone: 'Asia/Shanghai'
      })
    ).toBe('15 * * * *');
    expect(
      buildCronExpression({
        id: STUDIO_SCHEDULE_TRIGGER_ID,
        frequency: 'daily',
        minute: 30,
        hour: 9,
        weekday: 1,
        monthDay: 1,
        timezone: 'Asia/Shanghai'
      })
    ).toBe('30 9 * * *');
    expect(
      buildCronExpression({
        id: STUDIO_SCHEDULE_TRIGGER_ID,
        frequency: 'weekly',
        minute: 0,
        hour: 10,
        weekday: 1,
        monthDay: 1,
        timezone: 'Asia/Shanghai'
      })
    ).toBe('0 10 * * 1');
    expect(
      buildCronExpression({
        id: STUDIO_SCHEDULE_TRIGGER_ID,
        frequency: 'monthly',
        minute: 5,
        hour: 8,
        weekday: 1,
        monthDay: 15,
        timezone: 'Asia/Shanghai'
      })
    ).toBe('5 8 15 * *');
  });

  it('writes and parses multiple studio schedule triggers on WorkflowSpec', () => {
    const enabled = applySchedulesToSpec(baseSpec, [
      {
        id: STUDIO_SCHEDULE_TRIGGER_ID,
        frequency: 'weekly',
        minute: 0,
        hour: 9,
        weekday: 5,
        monthDay: 1,
        timezone: 'Asia/Shanghai'
      },
      {
        id: 'studio-schedule-2',
        frequency: 'daily',
        minute: 30,
        hour: 8,
        weekday: 1,
        monthDay: 1,
        timezone: 'Asia/Shanghai'
      }
    ]);
    const schedules = enabled.triggerContract.triggers.filter(
      (trigger) => trigger.kind === 'schedule'
    );
    expect(schedules).toHaveLength(2);
    expect(schedules[0]?.id).toBe(STUDIO_SCHEDULE_TRIGGER_ID);
    if (schedules[0]?.kind === 'schedule') {
      expect(schedules[0].schedule.cron).toBe('0 9 * * 5');
    }
    if (schedules[1]?.kind === 'schedule') {
      expect(schedules[1].schedule.cron).toBe('30 8 * * *');
    }

    const parsed = parseScheduleFormStates(enabled);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      id: STUDIO_SCHEDULE_TRIGGER_ID,
      frequency: 'weekly',
      hour: 9,
      weekday: 5
    });
    expect(describeSchedule(parsed[0]!)).toContain('周五');
    expect(parsed[1]).toMatchObject({
      id: 'studio-schedule-2',
      frequency: 'daily',
      hour: 8,
      minute: 30
    });

    const cleared = applySchedulesToSpec(enabled, []);
    expect(
      cleared.triggerContract.triggers.some(
        (trigger) => trigger.kind === 'schedule' && trigger.id.startsWith('studio-schedule')
      )
    ).toBe(false);
  });

  it('allocates sequential studio schedule ids', () => {
    expect(nextStudioScheduleTriggerId([])).toBe(STUDIO_SCHEDULE_TRIGGER_ID);
    expect(nextStudioScheduleTriggerId([STUDIO_SCHEDULE_TRIGGER_ID])).toBe('studio-schedule-2');
    expect(nextStudioScheduleTriggerId([STUDIO_SCHEDULE_TRIGGER_ID, 'studio-schedule-2'])).toBe(
      'studio-schedule-3'
    );
  });
});
