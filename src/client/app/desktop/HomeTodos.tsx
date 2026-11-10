import type { PersonalTodo, PersonalTodoPage } from '@keeco/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { Checkbox } from '@keeco/components/basic';
import { apiCommand, apiGet, createClientIdempotencyKey } from '@keeco/shared/api';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

export function useHomeTodos(identity: string, enabled: boolean) {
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
export function HomeTodos({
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
  useInterfaceLanguage();
  const client = useQueryClient();
  const key = ['home-dashboard', identity, 'personal-todos'];
  const query = useHomeTodos(identity, enabled);
  const draftKey = ['home-todo-draft', identity, showCompleted ? 'all' : 'home'];
  const draft = client.getQueryData<{
    title: string;
    editing?: PersonalTodo;
    creation?: { title: string; commandKey: string };
  }>(draftKey);
  const [title, setTitle] = useState(draft?.title ?? '');
  const [editing, setEditing] = useState<PersonalTodo | undefined>(draft?.editing);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const pending = useRef(false);
  const creation = useRef<{ title: string; commandKey: string } | undefined>(draft?.creation);
  useEffect(() => {
    client.setQueryData(draftKey, { title, editing, creation: creation.current });
  }, [title, editing, error, busy]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (adding || editing) input.current?.focus();
  }, [adding, editing]);
  const todos = query.data?.pages.flatMap((page) => page.todos) ?? [];
  async function save(todo?: PersonalTodo, completed?: boolean, retryOriginal = false) {
    if (pending.current) return;
    const nextTitle = retryOriginal
      ? creation.current!.title
      : completed === undefined
        ? title.trim()
        : todo!.title;
    if (!todo && creation.current && creation.current.title !== nextTitle) {
      setError(interfaceCopy('上次新增结果尚未确认，请先重试原内容或明确另建待办。'));
      return;
    }
    if (!nextTitle) return;
    pending.current = true;
    setBusy(todo?.id ?? 'new');
    setError('');
    try {
      if (!todo && !creation.current)
        creation.current = {
          title: nextTitle,
          commandKey: createClientIdempotencyKey('home-todo')
        };
      const { todo: saved } = await apiCommand<{ todo: PersonalTodo }>(
        '/api/v1/personal-todos' + (todo ? '/' + encodeURIComponent(todo.id) : ''),
        todo
          ? {
              title: nextTitle,
              completed: completed ?? todo.completed,
              expectedRevision: todo.revision
            }
          : creation.current!
      );
      client.setQueryData<{ pages: PersonalTodoPage[]; pageParams: unknown[] }>(key, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((page, index) => ({
                ...page,
                todos: todo
                  ? page.todos.map((item) => (item.id === saved.id ? saved : item))
                  : index === 0
                    ? [saved, ...page.todos.filter((item) => item.id !== saved.id)]
                    : page.todos
              }))
            }
          : { pages: [{ todos: [saved] }], pageParams: [undefined] }
      );
      window.dispatchEvent(new Event('keeco-personal-todos-changed'));
      if (completed === undefined) {
        if (!todo) creation.current = undefined;
        if (retryOriginal && title.trim() !== saved.title) {
          setEditing(saved);
        } else {
          setTitle('');
          setEditing(undefined);
          onClose();
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('待办保存失败，请重试。'));
    } finally {
      pending.current = false;
      setBusy(undefined);
    }
  }
  const row = (todo: PersonalTodo) => (
    <li className="home-todo-row" key={todo.id}>
      <Checkbox
        checked={todo.completed}
        disabled={!!busy}
        onChange={() => void save(todo, !todo.completed)}
      >
        <span className={todo.completed ? 'home-todo-completed' : undefined}>{todo.title}</span>
      </Checkbox>
      <Button
        aria-label={interfaceCopy('编辑待办：{{title}}', { title: todo.title })}
        disabled={!!busy}
        icon={<Pencil size={14} aria-hidden />}
        onClick={() => {
          if (creation.current) {
            setError(interfaceCopy('上次新增结果尚未确认，请先重试原内容或明确另建待办。'));
            return;
          }
          setEditing(todo);
          setTitle(todo.title);
          setError('');
          input.current?.focus();
        }}
      />
    </li>
  );
  return (
    <div className="home-personal-todos">
      {(adding || editing) && (
        <form
          className="home-todo-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save(editing);
          }}
        >
          <TextInput
            ref={input}
            aria-label={interfaceCopy(editing ? '编辑待办' : '新增待办')}
            placeholder={interfaceCopy('新增待办')}
            value={title}
            maxLength={500}
            disabled={!enabled || !!busy}
            onChange={(event) => setTitle(event.target.value)}
          />
          <Button
            htmlType="submit"
            type="primary"
            loading={busy === (editing?.id ?? 'new')}
            disabled={!enabled || !title.trim() || !!busy}
          >
            {interfaceCopy(editing ? '保存' : '添加')}
          </Button>
          {(adding || editing) && (
            <Button
              disabled={!!busy}
              onClick={() => {
                if (creation.current) {
                  setError(interfaceCopy('上次新增结果尚未确认，请先重试原内容或明确另建待办。'));
                  return;
                }
                setEditing(undefined);
                setTitle('');
                setError('');
                onClose();
              }}
            >
              {interfaceCopy('取消')}
            </Button>
          )}
        </form>
      )}
      {(error || (!busy && creation.current)) && (
        <p className="home-section-status" role="alert">
          {error || interfaceCopy('上次新增结果尚未确认，请先重试原内容或明确另建待办。')}
          {!editing && creation.current && (
            <>
              <Button disabled={!!busy} onClick={() => void save(undefined, undefined, true)}>
                {interfaceCopy('重试原内容')}
              </Button>
              <Button
                disabled={!!busy}
                onClick={() => {
                  creation.current = undefined;
                  setError(interfaceCopy('已保留当前标题，可另建待办；上次提交可能已经保存。'));
                }}
              >
                {interfaceCopy('另建待办')}
              </Button>
            </>
          )}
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
          {!!todos.filter((todo) => showCompleted || !todo.completed).length && (
            <ul className="home-list" aria-label={interfaceCopy('手动待办')}>
              {todos.filter((todo) => showCompleted || !todo.completed).map(row)}
            </ul>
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
