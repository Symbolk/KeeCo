import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, BellOff, GripHorizontal, Minus, Settings2, X } from 'lucide-react';
import { useAuth } from '@keeco/shared/auth';
import { Button } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api';
import type { RunningAgentsSnapshot } from '@keeco/contracts';
import { OfficePreviewProvider } from '../../shared/agent/OfficePreview';
import { personalCompanionApi } from '../session/personalCompanionApi';
import { useSessionView } from '../session/useSessionView';
import SessionComposerAdapter from '../session/SessionComposerAdapter';
import SessionTimeline from '../session/SessionTimeline';
import InteractionDock from '../genui/InteractionDock';
import { pendingApprovals } from '../genui/approvalPresentation';
import { openQuestions, orderedItems } from '../session/sessionReducer';
import { useSessionApi } from '../session/SessionAccess';
import { loadHomeTodos } from '../desktop/homeDashboardData';
import { CompanionExecutionAccess } from './CompanionExecutionAccess';
import { useCompanionWindow } from './useCompanionWindow';
import '../session/session.css';
import './CompanionWidget.css';

type Activity = 'idle' | 'working' | 'attention' | 'offline';
type WindowControl = ReturnType<typeof useCompanionWindow>;
export default function CompanionWidget() {
  const host = useCompanionWindow();
  const [activity, setActivity] = useState<Activity>('idle');
  const { user, status } = useAuth();
  const actor = `${user?.accountId ?? ''}:${user?.tenantId ?? ''}:${user?.id ?? ''}`;
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    document.documentElement.classList.add('companion-widget-document');
    return () => document.documentElement.classList.remove('companion-widget-document');
  }, []);
  useEffect(() => {
    if (host.state && !host.state.expanded) trigger.current?.focus({ preventScroll: true });
  }, [host.state?.expanded]);
  if (!host.available)
    return (
      <p>
        请在 KeeCo 桌面客户端打开知伴浮窗。<a href="/">返回 KeeCo</a>
      </p>
    );
  return (
    <main
      className="companion-widget"
      data-expanded={host.state?.expanded ?? false}
      data-quiet={host.state?.quiet ?? false}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !(event.target as Element).closest('[role="dialog"]')) {
          event.preventDefault();
          void host.command({ action: 'collapse' });
        }
      }}
    >
      <div className="companion-widget-mini">
        <div className="companion-widget-drag" title="拖动知伴">
          <GripHorizontal size={20} aria-hidden />
        </div>
        <button
          ref={trigger}
          className="companion-robot"
          data-activity={user ? activity : 'offline'}
          aria-label={host.state?.expanded ? '收起知伴机器人' : '展开知伴'}
          aria-expanded={host.state?.expanded ?? false}
          title={
            activity === 'attention'
              ? '有待确认事项'
              : activity === 'working'
                ? '知伴正在执行任务'
                : activity === 'offline'
                  ? '连接未就绪'
                  : '知伴'
          }
          disabled={!host.state}
          onClick={() =>
            void host.command({ action: host.state?.expanded ? 'collapse' : 'expand' })
          }
          onKeyDown={(event) => {
            const direction = (
              { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const
            )[event.key as 'ArrowLeft'];
            if (direction) {
              event.preventDefault();
              void host.command({ action: 'move', direction });
            }
          }}
        >
          <span className="companion-robot-antenna" aria-hidden />
          <span className="companion-robot-face" aria-hidden>
            <i />
            <i />
          </span>
          <span className="companion-robot-feet" aria-hidden />
          {host.state?.quiet && <BellOff className="companion-robot-quiet" size={13} aria-hidden />}
        </button>
        {host.error && (
          <span className="companion-mini-error" role="alert" title={host.error}>
            操作失败
          </span>
        )}
      </div>
      <section className="companion-widget-panel" hidden={!host.state?.expanded} aria-label="知伴">
        <header className="companion-widget-header">
          <strong>知伴</strong>
          <Button
            type="text"
            aria-label="本机知伴免打扰"
            aria-pressed={host.state?.quiet}
            disabled={host.busy}
            title="暂停本机知伴弹出提醒，任务继续运行"
            onClick={() => void host.command({ action: 'quiet', value: !host.state?.quiet })}
          >
            <BellOff size={17} />
          </Button>
          <Button
            type="text"
            aria-label="知伴设置"
            onClick={() => void host.command({ action: 'open', route: '/settings/companion' })}
          >
            <Settings2 size={17} />
          </Button>
          <Button
            type="text"
            aria-label="收起知伴"
            onClick={() => void host.command({ action: 'collapse' })}
          >
            <Minus size={18} />
          </Button>
          <Button
            type="text"
            aria-label="隐藏知伴浮窗"
            title="可从 KeeCo 托盘或知伴设置中恢复"
            onClick={() => void host.command({ action: 'hide' })}
          >
            <X size={18} />
          </Button>
        </header>
        {host.error && <p role="alert">{host.error}</p>}
        {status === 'loading' ? (
          <p role="status">正在验证账号…</p>
        ) : !user?.accountId ? (
          <Button type="text" onClick={() => void host.command({ action: 'open', route: '/' })}>
            在 KeeCo 中验证账号
          </Button>
        ) : (
          <OfficePreviewProvider key={actor}>
            <CompanionContent host={host} actor={actor} onActivity={setActivity} />
          </OfficePreviewProvider>
        )}
      </section>
    </main>
  );
}

function CompanionContent({
  host,
  actor,
  onActivity
}: {
  host: WindowControl;
  actor: string;
  onActivity(activity: Activity): void;
}) {
  const [tab, setTab] = useState<'conversation' | 'tasks'>('conversation');
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (host.state?.expanded) setStarted(true);
  }, [host.state?.expanded]);
  // Opening is a user gesture; passive startup never creates a session or starts a model call.
  const companion = useQuery({
    queryKey: ['companion-widget-session', actor],
    queryFn: personalCompanionApi.ensure,
    enabled: started,
    retry: false,
    staleTime: Infinity
  });
  const running = useQuery({
    queryKey: ['companion-widget-running', actor],
    queryFn: () => apiGet<RunningAgentsSnapshot>('/api/v1/running-agents'),
    enabled: started && !!host.state?.expanded,
    refetchInterval: host.state?.expanded ? 15000 : false,
    retry: false
  });
  const todos = useQuery({
    queryKey: ['companion-widget-todos', actor],
    queryFn: ({ signal }) => loadHomeTodos(undefined, signal),
    enabled: !!host.state?.expanded && tab === 'tasks',
    staleTime: 15000,
    retry: false
  });
  const open = (route: string) => void host.command({ action: 'open', route });
  const sessions =
    running.data?.agents
      .filter((agent) => agent.scope === 'keeco')
      .flatMap((agent) => agent.sessions) ?? [];
  return (
    <>
      <nav className="companion-widget-tabs" aria-label="知伴视图">
        <button onClick={() => setTab(tab === 'tasks' ? 'conversation' : 'tasks')}>
          {tab === 'tasks' ? '返回当前事项' : '执行与待确认'}
        </button>
        <Button
          type="text"
          aria-label="在 KeeCo 中查看完整记录"
          onClick={() => open(`/session/${companion.data?.companion.sessionId ?? 'companion'}`)}
        >
          <ArrowUpRight size={18} />
        </Button>
      </nav>
      <div className="companion-widget-conversation" hidden={tab !== 'conversation'}>
        {companion.data ? (
          <CompanionConversation
            sessionId={companion.data.companion.sessionId}
            open={open}
            onActivity={onActivity}
          />
        ) : (
          <p role={companion.isError ? 'alert' : 'status'}>
            {companion.isError ? '会话读取失败' : '正在读取会话…'}
            {companion.isError && (
              <Button type="text" onClick={() => void companion.refetch()}>
                重试
              </Button>
            )}
          </p>
        )}
      </div>
      {tab === 'tasks' && (
        <div className="companion-widget-tasks">
          <h2>正在执行</h2>
          {running.isError ? (
            <p role="alert">
              任务读取失败
              <Button type="text" onClick={() => void running.refetch()}>
                重试
              </Button>
            </p>
          ) : running.isPending ? (
            <p role="status">正在读取…</p>
          ) : !sessions.length ? (
            <p>当前没有正在执行的 KeeCo 任务</p>
          ) : (
            <ul>
              {sessions.map((item) => (
                <li key={item.sessionId}>
                  <button onClick={() => open(`/session/${item.sessionId}`)}>{item.title}</button>
                </li>
              ))}
            </ul>
          )}
          <h2>待确认</h2>
          {todos.isError ? (
            <p role="alert">
              待确认事项读取失败
              <Button type="text" onClick={() => void todos.refetch()}>
                重试
              </Button>
            </p>
          ) : todos.isPending ? (
            <p role="status">正在读取…</p>
          ) : (
            <>
              {!todos.data.todos.length && <p>最近会话中没有待确认事项</p>}
              <ul>
                {todos.data.todos.map((todo) => (
                  <li key={`${todo.sessionId}:${todo.itemId}`}>
                    <button
                      onClick={() =>
                        open(
                          `/session/${todo.sessionId}?highlightItem=${encodeURIComponent(todo.itemId)}`
                        )
                      }
                    >
                      {todo.title || todo.sessionTitle}
                    </button>
                  </li>
                ))}
              </ul>
              {(todos.data.failed > 0 || todos.data.truncated) && (
                <p role="status">部分事项未能读取，请在 KeeCo 中查看。</p>
              )}
              {todos.data.nextCursor && (
                <Button type="text" onClick={() => open('/')}>
                  查看更早的会话
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
function CompanionConversation({
  sessionId,
  open,
  onActivity
}: {
  sessionId: string;
  open(route: string): void;
  onActivity(activity: Activity): void;
}) {
  const session = useSessionView(sessionId);
  const api = useSessionApi();
  const state = session.state;
  const questions = openQuestions(state);
  const approvals = pendingApprovals(orderedItems(state));
  const activity: Activity =
    state.connection === 'offline' || state.connection === 'revoked' || state.status === 'error'
      ? 'offline'
      : questions.length || approvals.length
        ? 'attention'
        : state.liveRun
          ? 'working'
          : 'idle';
  useEffect(() => {
    onActivity(activity);
  }, [activity, onActivity]);
  return (
    <>
      <SessionTimeline
        presentation="assistant"
        agentProfile={{ name: '知伴' }}
        state={state}
        draft={false}
        sessionKey={sessionId}
        hasOlder={session.hasOlder}
        loadingOlder={session.loadingOlder}
        onLoadOlder={session.loadOlder}
        onSurfaceApplied={() => void session.refresh()}
        onOpenArtifact={() => open(`/session/${sessionId}`)}
        onOpenSession={(id) => open(`/session/${id}`)}
      />
      {state.status === 'error' && (
        <Button type="text" onClick={() => void session.refresh()}>
          重新连接
        </Button>
      )}
      <CompanionExecutionAccess />
      <SessionComposerAdapter
        scope={`companion:${sessionId}`}
        session={session}
        locked={
          state.status !== 'ready' ||
          state.connection === 'revoked' ||
          state.session?.lifecycle === 'archived'
        }
        attachedTop={
          state.status === 'ready' &&
          state.connection !== 'revoked' &&
          (questions.length > 0 || approvals.length > 0) ? (
            <InteractionDock
              questions={questions}
              approvals={approvals}
              onAnswer={async (answers) => {
                const values = answers.map(({ item, answer }) => ({
                  questionId: (item.payload as { questionId: string }).questionId,
                  answer
                }));
                await api.answerSessionQuestions(sessionId, values);
                await session.refresh();
              }}
              onDecideApproval={async (request, decision, offerDigest) => {
                try {
                  await api.decideRunApproval(request.runId, request.callId, {
                    requestDigest: request.requestDigest,
                    decision,
                    offerDigest
                  });
                } finally {
                  await session.refresh();
                }
              }}
            />
          ) : null
        }
      />
    </>
  );
}
