import {
  currentTimezone,
  type AutomationFrequency,
  type AutomationTask
} from './automationTaskModel';

/** Only prefill explicit, single schedules. Deadlines and missing times remain
 * unset so the review form asks for the actual execution instant. */
export function prepareAutomationDraft(
  candidate: string,
  now = new Date()
): Partial<AutomationTask> {
  const frequency: AutomationFrequency = { kind: 'once', time: '', timezone: currentTimezone() };
  const draft: Partial<AutomationTask> = {
    name: candidate.trim().slice(0, 100),
    prompt: candidate.trim(),
    frequency,
    enabled: true,
    source: 'agent_authored',
    modelId: 'auto',
    permission: '请求批准'
  };
  if (/(?:截止|之?内|之前|以后|起|直到|时区|UTC|GMT|北京时间|纽约|东京)/iu.test(candidate))
    return draft;
  const clocks = [
    ...candidate.matchAll(/(?<!\d)(\d{1,2})(?:[:：](\d{2})|[点时](半|\d{1,2}分?)?)(?!\d)/gu)
  ];
  if (clocks.length !== 1) return draft;
  const clock = clocks[0];
  let hour = Number(clock[1]);
  const minute = clock[2]
    ? Number(clock[2])
    : clock[3] === '半'
      ? 30
      : Number(clock[3]?.replace('分', '') || 0);
  if (hour > 23 || minute > 59) return draft;
  if (/(?:下午|晚上)/u.test(candidate) && hour < 12) hour += 12;
  if (/上午/u.test(candidate) && hour === 12) return draft;
  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const weekday = candidate.match(/每(?:周|星期)([一二三四五六日天])/u);
  const monthly = candidate.match(/每月\s*(\d{1,2})\s*[日号]/u);
  const date = candidate.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/u);
  const relative = candidate.match(/今天|明天|后天/u);
  const workdays = /每(?:个)?工作日/u.test(candidate);
  const daily = /每[天日]/u.test(candidate);
  if ([weekday, monthly, date, relative, workdays, daily].filter(Boolean).length !== 1)
    return draft;
  if (weekday) {
    const day = ['日天', '一', '二', '三', '四', '五', '六'].findIndex((value) =>
      value.includes(weekday[1])
    );
    draft.frequency = { ...frequency, kind: 'weekly', time, weekdays: [day] };
  } else if (workdays) {
    draft.frequency = { ...frequency, kind: 'weekly', time, weekdays: [1, 2, 3, 4, 5] };
  } else if (daily) {
    draft.frequency = { ...frequency, kind: 'daily', time, weekdays: [0, 1, 2, 3, 4, 5, 6] };
  } else if (monthly && Number(monthly[1]) >= 1 && Number(monthly[1]) <= 31) {
    draft.frequency = { ...frequency, kind: 'monthly', time, dayOfMonth: Number(monthly[1]) };
  } else if (date || relative) {
    const instant = new Date(now);
    if (date) {
      instant.setFullYear(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
      if (
        instant.getFullYear() !== Number(date[1]) ||
        instant.getMonth() !== Number(date[2]) - 1 ||
        instant.getDate() !== Number(date[3])
      )
        return draft;
    } else {
      instant.setDate(instant.getDate() + ({ 今天: 0, 明天: 1, 后天: 2 }[relative![0]] ?? 0));
    }
    instant.setHours(hour, minute, 0, 0);
    if (instant.getHours() !== hour || instant.getMinutes() !== minute || instant <= now)
      return draft;
    draft.frequency = { ...frequency, time, runAt: instant.toISOString() };
  }
  return draft;
}
