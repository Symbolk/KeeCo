import { TodoApiProvider, useTodoApi } from '../todos/TodoApi';
import { Select } from '@keeco/components/basic';
import { useQuery } from '@tanstack/react-query';
import type { PersonalTodo, PersonalTodoPage } from '@keeco/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, Link } from 'react-router-dom';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { Checkbox, ListItemButton } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api';
import { TodoEditor } from '../todos/TodoEditor';
import { TodoDetail } from '../todos/TodoDetail';
import { TodoFilters, filterTodos, emptyTodoFilter, type TodoFilter } from '../todos/TodoFilters';
import { detailsOf, dueLabel, todoGroup } from '../todos/model';
import '../todos/todos.css';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

export function useHomeTodos(identity: string, enabled: boolean) {
  const { get: apiGet } = useTodoApi();
  const key = ['home-dashboard', identity, 'personal-todos'];
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      apiGet<PersonalTodoPage>('/api/v1/personal-todos', {
        signal,
        query: pageParam ? { cursor: pageParam } : {}
      }),
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000
  });
}
function HomeTodosInner({
  identity,
  enabled,
  adding,
  onClose,
  showCompleted = true
}: {
  identity: string;
  enabled: boolean;
  adding: boolean;
  onClose: () => void;
  showCompleted?: boolean;
}) {
  const { get: apiGet, command: apiCommand } = useTodoApi();
  useInterfaceLanguage();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const key = ['home-dashboard', identity, 'personal-todos'];
  const query = useHomeTodos(identity, enabled);
  const [selected, setSelected] = useState<PersonalTodo>();
  const [fullEditor, setFullEditor] = useState<PersonalTodo | 'new'>();
  const editor = fullEditor ?? (adding && enabled ? 'new' : undefined);
  function closeEditor() {
    setFullEditor(undefined);
    onClose();
  }
  const filterKey = ['todo-list-filter', identity];
  const [filter, setFilter] = useState<TodoFilter>(
    () => client.getQueryData<TodoFilter>(filterKey) ?? emptyTodoFilter
  );
  const [undo, setUndo] = useState<PersonalTodo>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const pending = useRef(false);
  useEffect(() => {
    const id = params.get('todoId');
    if (!showCompleted || !id || !enabled) return;
    let current = true;
    void apiGet<{ todo: PersonalTodo }>('/api/v1/personal-todos/' + encodeURIComponent(id))
      .then((result) => {
        if (current) setSelected(result.todo);
      })
      .catch((e) => {
        if (current) setError(e instanceof Error ? e.message : '待办读取失败。');
      });
    return () => {
      current = false;
    };
  }, [params.get('todoId'), showCompleted, enabled]);

  const todos = query.data?.pages.flatMap((page) => page.todos) ?? [];
  useEffect(() => {
    if (showCompleted && query.hasNextPage && !query.isFetching && !query.isError)
      void query.fetchNextPage();
  }, [showCompleted, query.hasNextPage, query.isFetching, query.isError, query.data]);
  function savedFull(saved: PersonalTodo) {
    setFullEditor(undefined);
    setSelected(saved);
    onClose();
    void client.invalidateQueries({ queryKey: key });
    window.dispatchEvent(new Event('keeco-personal-todos-changed'));
  }
  async function save(todo: PersonalTodo, completed: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(todo.id);
    setError('');
    try {
      const { todo: saved } = await apiCommand<{ todo: PersonalTodo }>(
        '/api/v1/personal-todos/' + encodeURIComponent(todo.id),
        { title: todo.title, completed, expectedRevision: todo.revision }
      );
      client.setQueryData<{ pages: PersonalTodoPage[]; pageParams: unknown[] }>(key, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                todos: page.todos.map((item) => (item.id === saved.id ? saved : item))
              }))
            }
          : { pages: [{ todos: [saved] }], pageParams: [undefined] }
      );
      setUndo(saved);
      if (selected?.id === saved.id) setSelected(saved);
      if (saved.series?.nextId) void client.invalidateQueries({ queryKey: key });
      window.dispatchEvent(new Event('keeco-personal-todos-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('待办保存失败，请重试。'));
    } finally {
      pending.current = false;
      setBusy(undefined);
    }
  }
  const row = (todo: PersonalTodo) => (
    <li className="keeco-todo-row" key={todo.id}>
      <Checkbox
        aria-label={todo.title}
        checked={todo.completed}
        disabled={!!busy || todo.sharing?.canEdit === false}
        onChange={() => void save(todo, !todo.completed)}
      />
      <ListItemButton className="keeco-todo-row-content" onClick={() => setSelected(todo)}>
        <span className={todo.completed ? 'home-todo-completed' : undefined}>{todo.title}</span>
        <span
          className={
            todoGroup(todo) === '已逾期' ? 'keeco-todo-meta keeco-todo-error' : 'keeco-todo-meta'
          }
        >
          {[
            dueLabel(todo),
            todo.sharing?.members.find((m) => m.role === 'assignee')?.name ?? '',
            todo.sharing?.role === 'participant'
              ? '参与'
              : todo.sharing?.role === 'assignee'
                ? '指派给我'
                : '',
            detailsOf(todo).status === 'in-progress' ? '进行中' : '',
            detailsOf(todo).priority === 'high' ? '高优先级' : '',
            ...detailsOf(todo).people.map((p) => p.name),
            detailsOf(todo).list,
            detailsOf(todo).subtasks.length
              ? `子待办 ${detailsOf(todo).subtasks.filter((s) => s.completed).length}/${detailsOf(todo).subtasks.length}`
              : ''
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </ListItemButton>
      <Button
        aria-label={interfaceCopy('编辑待办：{{title}}', { title: todo.title })}
        disabled={!!busy || todo.sharing?.canEdit === false}
        icon={<Pencil size={14} aria-hidden />}
        onClick={() => setFullEditor(todo)}
      />
    </li>
  );
  return (
    <div className="home-personal-todos">
      {showCompleted && (
        <TodoFilters
          identity={identity}
          value={filter}
          todos={todos}
          onChange={(value) => {
            setFilter(value);
            client.setQueryData(filterKey, value);
          }}
          onCreate={() => setFullEditor('new')}
        />
      )}
      {editor && (
        <TodoEditor
          key={typeof editor === 'string' ? 'new' : editor.id}
          identity={identity}
          todo={typeof editor === 'string' ? undefined : editor}
          onClose={closeEditor}
          onSaved={savedFull}
        />
      )}
      {selected && !editor && (
        <TodoDetail
          identity={identity}
          todo={
            todos.find((t) => t.id === selected.id && t.revision > selected.revision) ?? selected
          }
          onClose={() => {
            setSelected(undefined);
            setParams(
              (p) => {
                const next = new URLSearchParams(p);
                next.delete('todoId');
                return next;
              },
              { replace: true }
            );
          }}
          onEdit={() => setFullEditor(selected)}
          onSaved={(saved) => {
            setSelected(saved);
            void client.invalidateQueries({ queryKey: key });
          }}
          onRemoved={() => {
            setSelected(undefined);
            void client.invalidateQueries({ queryKey: key });
            window.dispatchEvent(new Event('keeco-personal-todos-changed'));
          }}
        />
      )}
      {undo && (
        <p role="status" className="keeco-todo-meta">
          {undo.completed ? '已完成' : '已重新打开'}
          <Button
            disabled={!!busy}
            onClick={() => {
              void save(undo, !undo.completed);
              setUndo(undefined);
            }}
          >
            撤销
          </Button>
        </p>
      )}
      {error && (
        <p className="home-section-status" role="alert">
          {error}
        </p>
      )}
      {!enabled ? (
        <p className="home-section-status">{interfaceCopy('登录后查看待办')}</p>
      ) : query.isError ? (
        <p className="home-section-status" role="alert">
          {query.error instanceof Error ? query.error.message : interfaceCopy('待办读取失败')}
          <Button onClick={() => void query.refetch()} disabled={query.isFetching}>
            {interfaceCopy('重试')}
          </Button>
        </p>
      ) : query.isPending ? (
        <p className="home-section-status" role="status">
          {interfaceCopy('正在读取待办…')}
        </p>
      ) : (
        <>
          {!todos.length && <p className="home-section-status">{interfaceCopy('暂无待办')}</p>}
          {!!filterTodos(
            todos.filter(
              (todo) => showCompleted || (!todo.completed && detailsOf(todo).status !== 'cancelled')
            ),
            showCompleted ? filter : emptyTodoFilter
          ).length && (
            <ul className="home-list" aria-label={interfaceCopy('手动待办')}>
              {filterTodos(
                todos.filter(
                  (todo) =>
                    showCompleted || (!todo.completed && detailsOf(todo).status !== 'cancelled')
                ),
                showCompleted ? filter : emptyTodoFilter
              )
                .sort((a, b) =>
                  showCompleted && filter.sort === 'due'
                    ? ['已逾期', '今天', '即将到期', '未设时间', '已完成', '已取消'].indexOf(
                        todoGroup(a)
                      ) -
                      ['已逾期', '今天', '即将到期', '未设时间', '已完成', '已取消'].indexOf(
                        todoGroup(b)
                      )
                    : 0
                )
                .map((todo, index, visible) => (
                  <Fragment key={todo.id}>
                    {showCompleted &&
                      filter.sort === 'due' &&
                      (index === 0 || todoGroup(visible[index - 1]!) !== todoGroup(todo)) && (
                        <li
                          className={
                            'keeco-todo-group-label' +
                            (todoGroup(todo) === '已逾期' ? ' keeco-todo-error' : '')
                          }
                        >
                          {todoGroup(todo)}
                        </li>
                      )}
                    {row(todo)}
                  </Fragment>
                ))}
            </ul>
          )}
          {showCompleted &&
            !query.hasNextPage &&
            todos.length > 0 &&
            !filterTodos(todos, filter).length && (
              <p className="home-section-status">没有符合条件的待办</p>
            )}
          {query.hasNextPage && (
            <Button disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
              {interfaceCopy('更多待办')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function HomeTodos(props: Parameters<typeof HomeTodosInner>[0]) {
  const [params, setParams] = useSearchParams();
  const connectionId =
    props.showCompleted !== false ? (params.get('todoConnectionId') ?? undefined) : undefined;
  const connections = useQuery({
    queryKey: ['todo-account-links', props.identity],
    queryFn: () =>
      apiGet<{
        mode: string;
        connections: { id: string; state: string; baseUrl: string; availability: string }[];
      }>('/api/v1/account/connection'),
    enabled: props.enabled && props.showCompleted !== false,
    retry: false
  });
  const links = connections.data?.connections?.filter((c) => c.state === 'connected') ?? [];
  return (
    <TodoApiProvider connectionId={connectionId}>
      {(links.length > 0 || connectionId) && (
        <Select
          aria-label="待办来源"
          value={connectionId ?? ''}
          options={[
            { value: '', label: '本机待办' },
            ...links.map((c) => ({ value: c.id, label: '账号待办 · ' + new URL(c.baseUrl).host }))
          ]}
          onChange={(value) =>
            setParams((old) => {
              const next = new URLSearchParams(old);
              next.delete('todoId');
              if (value) next.set('todoConnectionId', value);
              else next.delete('todoConnectionId');
              return next;
            })
          }
        />
      )}
      {connectionId && (
        <Link to={'/notifications?todoConnectionId=' + encodeURIComponent(connectionId)}>
          待办通知
        </Link>
      )}
      <HomeTodosInner
        key={connectionId ?? 'local'}
        {...props}
        identity={props.identity + (connectionId ? ':' + connectionId : '')}
      />
    </TodoApiProvider>
  );
}
