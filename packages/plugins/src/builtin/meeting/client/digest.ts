import type { MeetingDigest, MeetingPoint } from '@keeco/contracts';

export const digestSections = [
  ['overview', '会议概览'],
  ['notes', '讨论重点'],
  ['decisions', '决定'],
  ['requirements', '需求'],
  ['issues', '问题'],
  ['risks', '风险'],
  ['actions', '待办'],
  ['questions', '待确认']
] as const;

export function meetingTopicGroups(digest?: MeetingDigest) {
  const topics = new Map<string, { point: MeetingPoint; label: string }[]>();
  for (const [key, label] of digestSections) {
    if (key === 'overview') continue;
    for (const point of digest?.[key] ?? []) {
      if (!point.topic) continue;
      const items = topics.get(point.topic) ?? [];
      items.push({ point, label: key === 'notes' ? '' : label });
      topics.set(point.topic, items);
    }
  }
  return [...topics].map(([title, items]) => ({ title, items }));
}
