export function companionDay(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function composeCompanionGreeting(input: {
  now: Date;
  timeZone: string;
  lastInteraction: Date | null;
  interactionsLast7Days: number;
  empty: boolean;
}): string {
  if (!input.lastInteraction) return '第一次见面。你希望我怎样配合你？';
  const days = Math.max(
    0,
    Math.round(
      (Date.parse(companionDay(input.now, input.timeZone)) -
        Date.parse(companionDay(input.lastInteraction, input.timeZone))) /
        86_400_000
    )
  );
  const opening =
    days >= 60
      ? `好久不见，上次互动大约是 ${Math.floor(days / 30)} 个月前了。`
      : days >= 7
        ? `有 ${days} 天没见了，最近怎么样？`
        : days >= 2
          ? `隔了 ${days} 天，又见面了。`
          : days === 1
            ? '昨天见过，今天又见面了。'
            : input.interactionsLast7Days >= 5
              ? '最近我们常碰面。'
              : '今天又见面了。';
  return (
    opening +
    (input.empty
      ? '还没在这里聊过，你希望我怎样配合你？'
      : days >= 7
        ? '有什么想和我聊聊的吗？'
        : '最近配合得怎么样，有什么想调整的吗？')
  );
}
