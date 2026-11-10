import { Button, UnifiedSearchInput, Select, Tabs } from '@keeco/components/basic';
import { todoDueInstant, type PersonalTodo } from '@keeco/contracts';
import { detailsOf, todoGroup, todoPriorities } from './model';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api';
import type { ProjectCatalogView } from '@keeco/contracts';
export interface TodoFilter {
  view: string;
  search: string;
  priority: string;
  tag: string;
  list: string;
  sort: string;
  project: string;
  person: string;
}
export const emptyTodoFilter: TodoFilter = {
  view: 'all',
  search: '',
  priority: '',
  tag: '',
  list: '',
  sort: 'due',
  project: '',
  person: ''
};
export function filterTodos(todos: PersonalTodo[], filter: TodoFilter) {
  return todos
    .filter((t) => {
      const d = detailsOf(t),
        group = todoGroup(t);
      return (
        (filter.view === 'all' ||
          (filter.view === 'today' && (group === '今天' || group === '已逾期')) ||
          (filter.view === 'upcoming' && group === '即将到期') ||
          (filter.view === 'completed' && t.completed)) &&
        (!filter.search ||
          [t.title, d.description, ...d.tags, ...d.people.map((p) => p.name)]
            .join(' ')
            .toLocaleLowerCase()
            .includes(filter.search.toLocaleLowerCase())) &&
        (!filter.priority || d.priority === filter.priority) &&
        (!filter.tag || d.tags.includes(filter.tag)) &&
        (!filter.list || d.list === filter.list) &&
        (!filter.project || d.projectId === filter.project) &&
        (!filter.person || d.people.some((p) => p.contactId === filter.person))
      );
    })
    .sort((a, b) =>
      filter.sort === 'created'
        ? b.createdAt.localeCompare(a.createdAt)
        : filter.sort === 'priority'
          ? ['high', 'medium', 'low', 'none'].indexOf(detailsOf(a).priority) -
            ['high', 'medium', 'low', 'none'].indexOf(detailsOf(b).priority)
          : (Date.parse(todoDueInstant(detailsOf(a)) ?? '') || Number.MAX_SAFE_INTEGER) -
            (Date.parse(todoDueInstant(detailsOf(b)) ?? '') || Number.MAX_SAFE_INTEGER)
    );
}
export function TodoFilters({
  identity,
  value,
  onChange,
  todos,
  onCreate
}: {
  identity: string;
  value: TodoFilter;
  onChange: (v: TodoFilter) => void;
  todos: PersonalTodo[];
  onCreate: () => void;
}) {
  const patch = (p: Partial<TodoFilter>) => onChange({ ...value, ...p });
  const projects = useQuery({
    queryKey: ['todo-projects', identity],
    queryFn: () => apiGet<ProjectCatalogView>('/api/v1/projects'),
    retry: false
  });
  return (
    <div className="keeco-todo-filters">
      <div className="keeco-todo-actions">
        <Tabs
          activeKey={value.view}
          onChange={(view) => patch({ view })}
          items={[
            { key: 'all', label: '全部' },
            { key: 'today', label: '今天' },
            { key: 'upcoming', label: '即将到期' },
            { key: 'completed', label: '已完成' }
          ]}
        />
        <Button type="primary" onClick={onCreate}>
          ＋ 新增待办
        </Button>
      </div>
      <div className="keeco-todo-toolbar">
        <UnifiedSearchInput
          aria-label="搜索待办"
          placeholder="搜索待办"
          value={value.search}
          onChange={(search) => patch({ search })}
        />
        <Select
          aria-label="优先级筛选"
          value={value.priority}
          options={[
            { value: '', label: '全部优先级' },
            ...Object.entries(todoPriorities).map(([value, label]) => ({ value, label }))
          ]}
          onChange={(priority) => patch({ priority })}
        />
        <Select
          aria-label="清单筛选"
          value={value.list}
          options={[
            { value: '', label: '全部清单' },
            ...[...new Set(todos.map((t) => detailsOf(t).list).filter(Boolean))].map((value) => ({
              value,
              label: value
            }))
          ]}
          onChange={(list) => patch({ list })}
        />
        <Select
          aria-label="标签筛选"
          value={value.tag}
          options={[
            { value: '', label: '全部标签' },
            ...[...new Set(todos.flatMap((t) => detailsOf(t).tags))].map((value) => ({
              value,
              label: value
            }))
          ]}
          onChange={(tag) => patch({ tag })}
        />
        <Select
          aria-label="项目筛选"
          value={value.project || ''}
          options={[
            { value: '', label: '全部项目' },
            ...[
              ...new Set(
                todos.flatMap((t) => (detailsOf(t).projectId ? [detailsOf(t).projectId!] : []))
              )
            ].map((id) => ({
              value: id,
              label: projects.data?.projects.find((p) => p.id === id)?.name ?? '不可访问的项目'
            }))
          ]}
          onChange={(project) => patch({ project })}
        />
        <Select
          aria-label="关联人员筛选"
          value={value.person || ''}
          options={[
            { value: '', label: '全部关联人员' },
            ...[
              ...new Map(
                todos.flatMap((t) => detailsOf(t).people).map((p) => [p.contactId, p])
              ).values()
            ].map((p) => ({ value: p.contactId, label: p.name }))
          ]}
          onChange={(person) => patch({ person })}
        />
        <Select
          aria-label="排序"
          value={value.sort}
          options={[
            { value: 'due', label: '按截止时间排序' },
            { value: 'priority', label: '按优先级排序' },
            { value: 'created', label: '按创建时间排序' }
          ]}
          onChange={(sort) => patch({ sort })}
        />
      </div>
    </div>
  );
}
