import { formatDateTime } from '@keeco/shared/dateTime';
import { emptyTodoDetails, todoDate, todoDueInstant, type PersonalTodo } from '@keeco/contracts';
export const todoStates = {
  pending: '未开始',
  'in-progress': '进行中',
  completed: '已完成',
  cancelled: '已取消'
};
export const todoPriorities = { none: '无优先级', low: '低', medium: '中', high: '高' };
export function detailsOf(todo: PersonalTodo) {
  return (
    todo.details ?? {
      ...emptyTodoDetails(),
      status: todo.completed ? ('completed' as const) : ('pending' as const)
    }
  );
}
export function dueLabel(todo: PersonalTodo) {
  const d = detailsOf(todo);
  if (!d.due) return '';
  return d.due.kind === 'date' ? d.due.value : formatDateTime(d.due.value, d.timeZone);
}
export function todoGroup(todo: PersonalTodo, now = new Date()) {
  const d = detailsOf(todo);
  if (d.status === 'completed') return '已完成';
  if (d.status === 'cancelled') return '已取消';
  if (!d.due) return '未设时间';
  const due = todoDueInstant(d)!;
  if (Date.parse(due) < now.getTime()) return '已逾期';
  if (
    todoDate(d.due, d.timeZone) ===
    todoDate({ kind: 'instant', value: now.toISOString() }, d.timeZone)
  )
    return '今天';
  return '即将到期';
}
