import type { AutomationFrequency, AutomationTask } from './automationTaskModel';

export interface AutomationTemplate {
  id: string;
  name: string;
  description: string;
  prompt: string;
  executionPrompt: string;
  frequency: AutomationFrequency;
  suggestedSchedule: string;
  tone: 'blue' | 'violet' | 'green';
}

export const automationTemplates: AutomationTemplate[] = [
  {
    id: 'daily-brief',
    executionPrompt: '汇总今天的日程、未读信息和优先事项，生成工作简报。',
    name: '每日简报',
    description: '整理日程、未读信息和优先事项，形成每日工作摘要。',
    prompt:
      '我想创建一个每日工作简报自动化。请先和我确认需要汇总的信息来源、简报结构、执行时间和输出方式，再整理成可创建的自动化任务。',
    frequency: { kind: 'daily', time: '08:00', weekdays: [1, 2, 3, 4, 5] },
    suggestedSchedule: '工作日 08:00',
    tone: 'blue'
  },
  {
    id: 'weekly-review',
    executionPrompt: '回顾本周的高优任务、进展与阻塞，生成周报并列出需要跟进的事项。',
    name: '每周回顾',
    description: '将本周高优任务、进展与阻塞整理成简明的状态更新。',
    prompt:
      '我想创建一个每周工作回顾自动化。请通过对话帮我明确需要纳入的任务范围、周报结构、执行时间和输出方式，再整理成可创建的自动化任务。',
    frequency: { kind: 'weekly', time: '16:00', weekdays: [5] },
    suggestedSchedule: '每周五 16:00',
    tone: 'violet'
  },
  {
    id: 'follow-up-monitor',
    executionPrompt: '检查近期活动和待办，列出需要我跟进的事项及原因。',
    name: '跟进监控',
    description: '定期检查近期活动与待办，标记需要关注或跟进的事项。',
    prompt:
      '我想创建一个需要我跟进的事项监控自动化。请先询问我监控对象、判定条件、执行频率和通知方式，再整理成可创建的自动化任务。',
    frequency: { kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] },
    suggestedSchedule: '工作日 09:00',
    tone: 'green'
  }
];

export function automationTemplateById(templateId?: string): AutomationTemplate | undefined {
  return automationTemplates.find((template) => template.id === templateId);
}

export function automationTaskFromTemplate(templateId?: string): Partial<AutomationTask> {
  const template = automationTemplateById(templateId);
  if (!template) return {};
  return {
    name: template.name,
    prompt: template.executionPrompt,
    frequency: {
      ...template.frequency,
      weekdays: template.frequency.weekdays ? [...template.frequency.weekdays] : undefined
    }
  };
}

export function automationConversationPath(): string {
  return '/?purpose=automation';
}
