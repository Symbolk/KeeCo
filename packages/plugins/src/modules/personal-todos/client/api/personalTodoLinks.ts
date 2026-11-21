import type { PersonalTodoPage } from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api/index';

export function listLinkedPersonalTodos(
  kind: 'session' | 'calendar',
  target: string,
  signal?: AbortSignal
) {
  return apiGet<PersonalTodoPage>(
    `/api/v1/personal-todos/links/${kind}/${encodeURIComponent(target)}`,
    signal ? { signal } : undefined
  );
}
