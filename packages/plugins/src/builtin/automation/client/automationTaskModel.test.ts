import { describe, expect, it } from 'vitest';
import {
  formatFrequency,
  fromAutomationTaskWire,
  normalizeClockTime,
  toAutomationTaskRequest,
  type AutomationTask
} from '@keeco/plugins/builtin/automation/client/automationTaskModel';

function taskFixture(overrides?: Partial<AutomationTask>): AutomationTask {
  return {
    id: 'task-1',
    name: '每日简报',
    prompt: '汇总昨天的告警',
    agentId: 'agent-1',
    modelId: 'auto',
    permission: '帮我批准',
    frequency: { kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] },
    enabled: true,
    source: 'manual',
    createdAt: '2026-08-29T00:00:00Z',
    updatedAt: '2026-08-29T00:00:00Z',
    ...overrides
  };
}

describe('automation task wire mapping', () => {
  it('maps a manual task to the platform contract with the CAS guard', () => {
    const request = toAutomationTaskRequest(
      taskFixture({ version: 4, definitionDigest: 'sha256:abcd' })
    );

    expect(request).toMatchObject({
      name: '每日简报',
      source: 'manual',
      permission: 'auto_approve',
      enabled: true,
      patchFields: undefined
    });
    expect(request.schedule.timezone).toBeTruthy();
    expect(request.schedule.kind).toBe('weekly');
  });

  it('preserves conversation authoring provenance when editing a task', () => {
    const request = toAutomationTaskRequest(
      taskFixture({ source: 'conversation', agentId: 'agent-9' })
    );
    expect(request.source).toBe('conversation');
  });

  it('projects the wire task with version and digest, legacy conversation read-only', () => {
    const task = fromAutomationTaskWire({
      id: 'task-2',
      tenantId: 'tenant-1',
      name: '每周回顾',
      prompt: '整理本周进展',
      permission: 'request_approval',
      schedule: { kind: 'weekly', time: '09:00', weekdays: [1], timezone: 'UTC' },
      enabled: false,
      source: 'conversation',
      createdAt: '2026-08-29T00:00:00Z',
      updatedAt: '2026-08-29T00:00:00Z',
      version: 2,
      definitionDigest: 'sha256:beef'
    });

    expect(task.source).toBe('conversation');
    expect(task.version).toBe(2);
    expect(task.definitionDigest).toBe('sha256:beef');
    expect(task.enabled).toBe(false);
  });
});

describe('schedule presentation', () => {
  it('formats the supported recurrences', () => {
    expect(formatFrequency({ kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] })).toBe(
      '工作日 09:00'
    );
    expect(formatFrequency({ kind: 'weekly', time: '08:30', weekdays: [1] })).toBe('每周一 08:30');
    expect(formatFrequency({ kind: 'monthly', time: '09:00', dayOfMonth: 1 })).toBe(
      '每月1日 09:00'
    );
  });

  it('normalizes legacy clock values before saving a schedule', () => {
    expect(normalizeClockTime('8:5')).toBe('08:05');
    expect(normalizeClockTime('18:45')).toBe('18:45');
    expect(normalizeClockTime('Invalid Date')).toBe('09:00');
    expect(normalizeClockTime('24:00')).toBe('09:00');
  });
});
