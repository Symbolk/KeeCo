import type { TodoDetails } from '@keeco/contracts';

export type TodoEditValue = { title: string; details: TodoDetails };
export type TodoMergeField = 'title' | keyof TodoDetails;
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Preserve independent edits; overlapping edits require an explicit field choice. */
export function mergeTodoEdits(base: TodoEditValue, mine: TodoEditValue, latest: TodoEditValue) {
  const merged: TodoEditValue = { title: latest.title, details: { ...latest.details } };
  const conflicts: TodoMergeField[] = [];
  const choose = (
    key: TodoMergeField,
    oldValue: unknown,
    mineValue: unknown,
    latestValue: unknown
  ) => {
    if (equal(mineValue, oldValue)) return latestValue;
    if (!equal(latestValue, oldValue) && !equal(mineValue, latestValue)) conflicts.push(key);
    return mineValue;
  };
  merged.title = choose('title', base.title, mine.title, latest.title) as string;
  for (const key of Object.keys(base.details) as (keyof TodoDetails)[]) {
    Object.assign(merged.details, {
      [key]: choose(key, base.details[key], mine.details[key], latest.details[key])
    });
  }
  return { merged, conflicts };
}

export const todoFieldLabels: Record<TodoMergeField, string> = {
  title: '名称',
  description: '描述',
  status: '状态',
  priority: '优先级',
  start: '开始时间',
  due: '截止时间',
  timeZone: '时区',
  reminders: '提醒',
  recurrence: '重复',
  tags: '标签',
  list: '清单',
  projectId: '所属项目',
  people: '关联人员',
  subtasks: '子待办',
  links: '关联内容'
};
