import { record } from '@keeco/shared/pluginUI/callValues';
import type { ApprovalDisplay } from '@keeco/shared/pluginUI/approvalDisplay';

export function agendaApprovalDisplay(tool: unknown, value: unknown): ApprovalDisplay | undefined {
  const input = record(value);
  if (
    tool !== 'agenda.events.create' ||
    typeof input?.title !== 'string' ||
    typeof input.startsAt !== 'string' ||
    typeof input.endsAt !== 'string'
  )
    return;
  return {
    label: '日程确认',
    title: input.title,
    icon: 'calendar',
    facts: [
      { label: '建议时间', from: input.startsAt, to: input.endsAt },
      { label: '将写入', text: 'KeeCo 日程' }
    ],
    ...(typeof input.text === 'string' && { sourceQuote: input.text })
  };
}
