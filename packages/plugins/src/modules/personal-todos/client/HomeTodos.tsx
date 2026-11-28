import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { TodoApiProvider, useTodoApi } from './TodoApi';
import { Dropdown, Select } from '@keeco/components/basic';
import type { PersonalTodo, PersonalTodoPage, ProjectCatalogView } from '@keeco/contracts';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, Link } from 'react-router-dom';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { Checkbox, ListItemButton } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api';
import { TodoEditor } from './TodoEditor';
import { TodoDetail } from './TodoDetail';
import { TodoFilters, filterTodos, emptyTodoFilter, type TodoFilter } from './TodoFilters';
import { detailsOf, todoGroup, todoGroupHeading, todoListMeta } from './model';
import './todos.css';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

type TodoPages = { pages: PersonalTodoPage[]; pageParams: unknown[] };
export function writeHomeTodo(
  client: ReturnType<typeof useQueryClient>,
  key: readonly unknown[],
  saved: PersonalTodo
) {
  client.setQueryData<TodoPages>(key, (old) => {
    if (!old?.pages.length) return { pages: [{ todos: [saved] }], pageParams: [undefined] };
    let found = false;
    const pages = old.pages.map((page) => ({
      ...page,
      todos: page.todos.map((item) => {
        if (item.id !== saved.id) return item;
        found = true;
        return saved;
      })
    }));
    if (!found) pages[0] = { ...pages[0]!, todos: [saved, ...pages[0]!.todos] };
    return { ...old, pages };
  });
  window.dispatchEvent(new Event('keeco-personal-todos-changed'));
}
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
  onBack,
  showCompleted = true,
  source
}: {
  identity: string;
  enabled: boolean;
  adding: boolean;
  onClose: () => void;
  onBack?: () => void;
  showCompleted?: boolean;
  source?: ReactNode;
}) {
  const { get: apiGet, command: apiCommand, remote } = useTodoApi();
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
        if (current) setError(e instanceof Error ? e.message : interfaceCopy('待办读取失败。'));
      });
    return () => {
      current = false;
    };
  }, [params.get('todoId'), showCompleted, enabled]);

  const todos = query.data?.pages.flatMap((page) => page.todos) ?? [];
  const projects = useQuery({
    queryKey: ['todo-projects', identity],
    queryFn: () => apiGet<ProjectCatalogView>('/api/v1/projects'),
    enabled: enabled && !remote && todos.some((todo) => detailsOf(todo).projectId),
    retry: false
  });
  useEffect(() => {
    if (enabled && showCompleted && query.hasNextPage && !query.isFetching && !query.isError)
      void query.fetchNextPage();
  }, [enabled, showCompleted, query.hasNextPage, query.isFetching, query.isError, query.data]);
  function remember(saved: PersonalTodo) {
    writeHomeTodo(client, key, saved);
    if (selected?.id === saved.id) setSelected(saved);
    if (saved.series?.nextId) void client.invalidateQueries({ queryKey: key });
  }
  function savedFull(saved: PersonalTodo) {
    setFullEditor(undefined);
    setSelected(saved);
    onClose();
    remember(saved);
    void client.invalidateQueries({ queryKey: key });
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
      remember(saved);
      setUndo(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('待办保存失败，请重试。'));
    } finally {
      pending.current = false;
      setBusy(undefined);
    }
  }
  const visible = filterTodos(
    todos.filter(
      (todo) => showCompleted || (!todo.completed && detailsOf(todo).status !== 'cancelled')
    ),
    showCompleted ? filter : emptyTodoFilter
  );
  const grouped = showCompleted && filter.sort === 'due';
  const groups = new Map<string, PersonalTodo[]>();
  if (grouped) {
    for (const todo of visible) {
      const label = todoGroup(todo);
      const items = groups.get(label);
      if (items) items.push(todo);
      else groups.set(label, [todo]);
    }
  }
  const sections = grouped
    ? (['已逾期', '今天', '即将到期', '未设时间', '已完成', '已取消'] as const)
        .map((label) => ({ label, items: groups.get(label) ?? [] }))
        .filter(({ items }) => items.length > 0)
    : [{ label: '', items: visible }];
  const selectedTodo =
    selected &&
    (todos.find((todo) => todo.id === selected.id && todo.revision > selected.revision) ??
      selected);
  function closeDetail() {
    setSelected(undefined);
    if (params.has('todoId'))
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('todoId');
          return next;
        },
        { replace: true }
      );
  }
  const row = (todo: PersonalTodo) => {
    const details = detailsOf(todo);
    const meta = todoListMeta(todo, {
      projectName: details.projectId
        ? (projects.data?.projects?.find((project) => project.id === details.projectId)?.name ?? '')
        : '',
      omitUndated: showCompleted && filter.sort === 'due' && todoGroup(todo) === '未设时间'
    });
    return (
      <li className="keeco-todo-row" key={todo.id}>
        <Checkbox
          aria-label={todo.title}
          checked={todo.completed}
          disabled={!!busy || todo.sharing?.canEdit === false}
          onChange={() => void save(todo, !todo.completed)}
        />
        <ListItemButton className="keeco-todo-row-content" onClick={() => setSelected(todo)}>
          <span className={todo.completed ? 'home-todo-completed' : undefined}>{todo.title}</span>
          {meta.text && (
            <StatusNotice
              as="span"
              tone="info"
              className={meta.alert ? 'keeco-todo-meta keeco-todo-error' : 'keeco-todo-meta'}
            >
              {meta.text}
            </StatusNotice>
          )}
        </ListItemButton>
        <Dropdown
          autoFocus
          trigger={['click']}
          menu={{
            items: [
              {
                key: 'edit',
                label: interfaceCopy('编辑'),
                disabled: !!busy || todo.sharing?.canEdit === false
              },
              {
                key: 'done',
                label: interfaceCopy(todo.completed ? '重新打开' : '标记完成'),
                disabled: !!busy || todo.sharing?.canEdit === false
              }
            ],
            onClick: ({ key: action }) => {
              if (action === 'edit') setFullEditor(todo);
              if (action === 'done') void save(todo, !todo.completed);
            }
          }}
        >
          <Button
            className="keeco-todo-more"
            aria-haspopup="menu"
            aria-label={interfaceCopy('更多操作：{{title}}', { title: todo.title })}
            onClick={(event) => event.stopPropagation()}
          >
            ⋯
          </Button>
        </Dropdown>
      </li>
    );
  };
  return (
    <div className="home-personal-todos">
      {showCompleted && (
        <header className="keeco-todo-page-heading">
          <div className="keeco-todo-page-title">
            {onBack && (
              <Button
                aria-label={interfaceCopy('返回首页')}
                icon={<ChevronLeft size={18} aria-hidden />}
                onClick={onBack}
              />
            )}
            <h1>{interfaceCopy('待办')}</h1>
          </div>
          <Button type="primary" disabled={!enabled} onClick={() => setFullEditor('new')}>
            {interfaceCopy('新增待办')}
          </Button>
        </header>
      )}
      {showCompleted && (
        <TodoFilters
          projects={projects.data}
          value={filter}
          todos={todos}
          source={source}
          count={enabled && query.isSuccess && !query.hasNextPage ? visible.length : undefined}
          onChange={(value) => {
            setFilter(value);
            client.setQueryData(filterKey, value);
          }}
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
      {enabled && selectedTodo && !editor && (
        <TodoDetail
          key={selectedTodo.id}
          identity={identity}
          todo={selectedTodo}
          onClose={closeDetail}
          onEdit={() => setFullEditor(selectedTodo)}
          onSaved={(saved) => {
            setSelected(saved);
            remember(saved);
            void client.invalidateQueries({ queryKey: key });
          }}
          onRemoved={() => {
            closeDetail();
            void client.invalidateQueries({ queryKey: key });
            window.dispatchEvent(new Event('keeco-personal-todos-changed'));
          }}
        />
      )}
      {undo && (
        <StatusNotice as="p" tone="success" role="status" className="keeco-todo-meta">
          {interfaceCopy(undo.completed ? '已完成' : '已重新打开')}
          <Button
            disabled={!!busy}
            onClick={() => {
              void save(undo, !undo.completed);
              setUndo(undefined);
            }}
          >
            {interfaceCopy('撤销')}
          </Button>
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="p" tone="error" className="home-section-status" role="alert">
          {error}
        </StatusNotice>
      )}
      {!enabled ? (
        <p className="home-section-status">{interfaceCopy('登录后查看待办')}</p>
      ) : query.isError ? (
        <StatusNotice as="p" tone="error" className="home-section-status" role="alert">
          {query.error instanceof Error ? query.error.message : interfaceCopy('待办读取失败')}
          <Button onClick={() => void query.refetch()} disabled={query.isFetching}>
            {interfaceCopy('重试')}
          </Button>
        </StatusNotice>
      ) : query.isPending ? (
        <ContentState busy title={interfaceCopy('正在读取待办…')} className="home-section-status" />
      ) : (
        <>
          {!todos.length && (
            <StatusNotice as="p" tone="neutral" className="home-section-status">
              {interfaceCopy('暂无待办')}
            </StatusNotice>
          )}
          {!!visible.length && (
            <ul className="home-list" aria-label={interfaceCopy('手动待办')}>
              {sections.map(({ label, items }) => (
                <Fragment key={label}>
                  {label && (
                    <li
                      className={
                        'keeco-todo-group-label' + (label === '已逾期' ? ' keeco-todo-error' : '')
                      }
                    >
                      <span className="keeco-todo-group-wide">{todoGroupHeading(label)}</span>
                      <span className="keeco-todo-group-narrow">{label}</span>
                      <span className="keeco-todo-group-count"> · {items.length}</span>
                    </li>
                  )}
                  {items.map(row)}
                </Fragment>
              ))}
            </ul>
          )}
          {showCompleted && !query.hasNextPage && todos.length > 0 && !visible.length && (
            <p className="home-section-status">{interfaceCopy('没有符合条件的待办')}</p>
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

export function HomeTodos(props: Omit<Parameters<typeof HomeTodosInner>[0], 'source'>) {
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
  const source =
    props.showCompleted === false ? undefined : (
      <>
        <Select
          aria-label={interfaceCopy('待办来源')}
          value={connectionId ?? ''}
          popupMatchSelectWidth={false}
          options={[
            {
              value: '',
              label:
                connections.data?.mode === 'cloud'
                  ? interfaceCopy('账号待办')
                  : connections.data?.mode === 'local'
                    ? interfaceCopy('本机待办')
                    : interfaceCopy('当前待办')
            },
            ...links.map((c) => ({
              value: c.id,
              label: interfaceCopy('账号待办') + ' · ' + new URL(c.baseUrl).host
            }))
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
        {connectionId && (
          <Link to={'/notifications?todoConnectionId=' + encodeURIComponent(connectionId)}>
            {interfaceCopy('待办通知')}
          </Link>
        )}
      </>
    );
  return (
    <TodoApiProvider connectionId={connectionId}>
      <HomeTodosInner
        key={JSON.stringify([props.identity, connectionId])}
        {...props}
        source={source}
        identity={props.identity + (connectionId ? ':' + connectionId : '')}
      />
    </TodoApiProvider>
  );
}
