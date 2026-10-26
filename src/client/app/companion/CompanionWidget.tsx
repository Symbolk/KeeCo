import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, BellOff, CalendarClock, ListTodo, Minus, Settings2, X } from 'lucide-react';
import { useAuth } from '@keeco/shared/auth';
import { Button } from '@keeco/components/basic';
import { OfficePreviewProvider } from '../../shared/agent/OfficePreview';
import { personalCompanionApi } from '../session/personalCompanionApi';
import { useSessionView } from '../session/useSessionView';
import SessionComposerAdapter from '../session/SessionComposerAdapter';
import InteractionDock from '../genui/InteractionDock';
import { pendingApprovals } from '../genui/approvalPresentation';
import { openQuestions, orderedItems } from '../session/sessionReducer';
import { useSessionApi } from '../session/SessionAccess';
import { CompanionExecutionAccess } from './CompanionExecutionAccess';
import { useCompanionWindow } from './useCompanionWindow';
import { useCompanionSignals } from './useCompanionSignals';
import '../session/session.css';
import './CompanionWidget.css';

type Activity = 'idle' | 'working' | 'attention' | 'offline';
type WindowControl = ReturnType<typeof useCompanionWindow>;
export default function CompanionWidget() {
  const host = useCompanionWindow();
  const [activityState, setActivityState] = useState<{ actor: string; value: Activity }>({
    actor: '',
    value: 'idle'
  });
  const { user, status } = useAuth();
  const actor = `${user?.accountId ?? ''}:${user?.tenantId ?? ''}:${user?.id ?? ''}`;
  const activity = activityState.actor === actor ? activityState.value : 'idle';
  const setActivity = useCallback((value: Activity) => setActivityState({ actor, value }), [actor]);
  const signals = useCompanionSignals(
    actor,
    host.available && !!host.state?.enabled && status === 'authenticated' && !!user?.accountId
  );
  const robotActivity = !user
    ? 'offline'
    : signals.newTodo
      ? 'new-todo'
      : activity === 'attention'
        ? 'attention'
        : signals.next
          ? 'agenda'
          : signals.runningIds.length || activity === 'working'
            ? 'working'
            : activity;
  const open = (route: string) => void host.command({ action: 'open', route });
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
        请在 KeeCo 桌面客户端打开扣嗒浮窗。<a href="/">返回 KeeCo</a>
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
        <button
          ref={trigger}
          className="companion-robot"
          data-activity={robotActivity}
          aria-label={host.state?.expanded ? '收起扣嗒机器人' : '展开扣嗒'}
          aria-expanded={host.state?.expanded ?? false}
          title={
            signals.newTodo
              ? '新增待办'
              : signals.next
                ? '30 分钟内有日程'
                : activity === 'attention'
                  ? '有待确认事项'
                  : activity === 'working'
                    ? '扣嗒正在执行任务'
                    : activity === 'offline'
                      ? '连接未就绪'
                      : '扣嗒'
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
          <span className="companion-robot-shell" title="拖动扣嗒" aria-hidden />
          <span className="companion-robot-face" aria-hidden>
            <svg className="companion-robot-mark" viewBox="0 0 240 180" focusable="false">
              <path d="M105 53 C92 37 74 36 59 50 L33 73 C16 88 17 112 33 126 C48 139 67 138 82 125 L155 68 C173 54 194 56 207 68 C224 83 225 106 209 121 C195 135 176 133 163 120" />
            </svg>
          </span>
          <span className="companion-robot-feet" aria-hidden />
          {host.state?.quiet && <BellOff className="companion-robot-quiet" size={13} aria-hidden />}
        </button>
        {signals.runningIds.length > 0 && (
          <button
            className="companion-signal companion-signal-running"
            aria-label={`${signals.runningIds.length} 个会话正在执行`}
            title={`${signals.runningIds.length} 个会话正在执行`}
            onClick={() =>
              open(signals.runningIds.length === 1 ? `/session/${signals.runningIds[0]}` : '/')
            }
          >
            {signals.runningIds.length}
          </button>
        )}
        {signals.next && (
          <button
            className="companion-signal companion-signal-agenda"
            aria-label="查看邻近日程"
            title={`30 分钟内：${signals.next.title}`}
            onClick={() => open(`/session/agenda?event=${signals.next!.id}`)}
          >
            <CalendarClock size={15} />
          </button>
        )}
        {signals.todoCount > 0 && (
          <button
            className="companion-signal companion-signal-todos"
            data-new={signals.newTodo}
            aria-label={`查看待办，已读取 ${signals.todoCount} 项${signals.partialTodos ? '，还有未读取事项' : ''}`}
            title={signals.newTodo ? '新增待办' : '查看待办'}
            onClick={() => open('/?homeTab=todos')}
          >
            <ListTodo size={15} />
          </button>
        )}
        {host.error && (
          <span className="companion-mini-error" role="alert" title={host.error}>
            操作失败
          </span>
        )}
      </div>
      <section className="companion-widget-panel" hidden={!host.state?.expanded} aria-label="扣嗒">
        <header className="companion-widget-header">
          <strong>扣嗒</strong>
          <Button
            type="text"
            aria-label="本机扣嗒免打扰"
            aria-pressed={host.state?.quiet}
            disabled={host.busy}
            title="暂停本机扣嗒弹出提醒，任务继续运行"
            onClick={() => void host.command({ action: 'quiet', value: !host.state?.quiet })}
          >
            <BellOff size={17} />
          </Button>
          <Button
            type="text"
            aria-label="扣嗒设置"
            onClick={() => void host.command({ action: 'open', route: '/settings/companion' })}
          >
            <Settings2 size={17} />
          </Button>
          <Button
            type="text"
            aria-label="收起扣嗒"
            onClick={() => void host.command({ action: 'collapse' })}
          >
            <Minus size={18} />
          </Button>
          <Button
            type="text"
            aria-label="隐藏扣嗒浮窗"
            title="可从 KeeCo 托盘或扣嗒设置中恢复"
            onClick={() => void host.command({ action: 'hide' })}
          >
            <X size={18} />
          </Button>
        </header>
        {host.error && <p role="alert">{host.error}</p>}
        {signals.unavailable && (
          <p role="status">
            部分状态读取失败{' '}
            <Button type="text" onClick={() => void signals.retry()}>
              重试
            </Button>
          </p>
        )}
        {status === 'loading' ? (
          <p role="status">正在验证账号…</p>
        ) : !user?.accountId ? (
          <Button type="text" onClick={() => void host.command({ action: 'open', route: '/' })}>
            在 KeeCo 中验证账号
          </Button>
        ) : (
          <OfficePreviewProvider key={actor}>
            <CompanionContent
              host={host}
              actor={actor}
              observedAt={signals.observedAt}
              onActivity={setActivity}
            />
          </OfficePreviewProvider>
        )}
      </section>
    </main>
  );
}

function CompanionContent({
  host,
  actor,
  observedAt,
  onActivity
}: {
  host: WindowControl;
  actor: string;
  observedAt: number;
  onActivity(activity: Activity): void;
}) {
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
  const open = (route: string) => void host.command({ action: 'open', route });
  return (
    <div className="companion-widget-conversation">
      {companion.data ? (
        <CompanionConversation
          sessionId={companion.data.companion.sessionId}
          observedAt={observedAt}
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
  );
}

function CompanionConversation({
  sessionId,
  observedAt,
  open,
  onActivity
}: {
  sessionId: string;
  observedAt: number;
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
  const refresh = session.refresh;
  const revoked = state.connection === 'revoked';
  useEffect(() => {
    // Native accessory windows may suspend their stream when the main app gains focus.
    // Reconcile the same session with the successful host-wide status observation.
    if (observedAt && !revoked) void refresh();
  }, [observedAt, refresh, revoked]);
  return (
    <>
      <div className="companion-widget-status">
        <span role={activity === 'offline' ? 'alert' : 'status'}>
          {state.connection === 'revoked'
            ? '会话访问已失效'
            : activity === 'offline'
              ? '连接中断'
              : state.status !== 'ready' || state.connection === 'connecting'
                ? '正在连接…'
                : activity === 'attention'
                  ? '等待你的确认'
                  : activity === 'working'
                    ? '正在执行'
                    : state.session?.lifecycle === 'archived'
                      ? '会话已归档'
                      : '已连接'}
        </span>
        <Button type="text" onClick={() => open(`/session/${sessionId}`)}>
          在主应用查看 <ArrowUpRight size={16} />
        </Button>
      </div>
      {activity === 'offline' && state.connection !== 'revoked' && (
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
