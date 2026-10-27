import { useEffect, useRef, useState } from 'react';
import { BellOff, CalendarClock, ListTodo } from 'lucide-react';
import { useAuth } from '@keeco/shared/auth';
import { useCompanionWindow } from './useCompanionWindow';
import { useCompanionSignals } from './useCompanionSignals';
import { CompanionAvatar } from './CompanionAvatar';
import { useCompanionDrag } from './useCompanionDrag';
import { personalCompanionApi } from '../session/personalCompanionApi';
import './CompanionWidget.css';

export default function CompanionWidget() {
  const host = useCompanionWindow();
  const trigger = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const opening = useRef(false);
  const [openError, setOpenError] = useState('');
  const [isOpening, setOpening] = useState(false);
  const { dragging, suppressClick, ...dragHandlers } = useCompanionDrag(host.command);
  const { user, status } = useAuth();
  const actor = `${user?.accountId ?? ''}:${user?.tenantId ?? ''}:${user?.id ?? ''}`;
  const signals = useCompanionSignals(
    actor,
    host.available && !!host.state?.enabled && status === 'authenticated' && !!user?.accountId
  );
  const runningIds = signals.runningIds;
  const working = runningIds.length > 0;
  const characterActivity =
    !user || !signals.runningReady
      ? 'offline'
      : working
        ? 'working'
        : signals.newTodo
          ? 'new-todo'
          : signals.next
            ? 'agenda'
            : 'idle';
  const open = (route: string) => void host.command({ action: 'open', route });
  const openConversation = async () => {
    if (opening.current) return;
    opening.current = true;
    setOpening(true);
    setOpenError('');
    try {
      const { companion } = await personalCompanionApi.ensure();
      await host.command({ action: 'open', route: `/session/${companion.sessionId}` });
    } catch {
      setOpenError('会话打开失败，点击考拉重试');
    } finally {
      opening.current = false;
      setOpening(false);
    }
  };
  const openMenu = async () => {
    if (menuOpen || dragging) return;
    setMenuOpen(true);
    setHovered(false);
    setKeyboardFocus(false);
    const action = await host.showMenu();
    setMenuOpen(false);
    trigger.current?.focus({ preventScroll: true });
    setHovered(false);
    setKeyboardFocus(false);
    if (action === 'open') void openConversation();
    else if (action === 'quiet-on' || action === 'quiet-off')
      void host.command({ action: 'quiet', value: action === 'quiet-on' });
    else if (action === 'settings') open('/settings/companion');
    else if (action === 'hide') void host.command({ action: 'hide' });
  };
  useEffect(() => {
    document.documentElement.classList.add('companion-widget-document');
    return () => document.documentElement.classList.remove('companion-widget-document');
  }, []);
  if (!host.available)
    return (
      <p>
        请在 KeeCo 桌面客户端打开考拉浮窗。<a href="/">返回 KeeCo</a>
      </p>
    );
  return (
    <main className="companion-widget" data-quiet={host.state?.quiet ?? false}>
      <div
        className="companion-widget-mini"
        onPointerLeave={() => setHovered(false)}
        onFocusCapture={(event) => {
          if (event.target.matches(':focus-visible')) setKeyboardFocus(true);
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          setMenuOpen(false);
          trigger.current?.focus({ preventScroll: true });
          setHovered(false);
          setKeyboardFocus(false);
        }}
      >
        <button
          ref={trigger}
          className="companion-character"
          data-dragging={dragging}
          {...dragHandlers}
          data-activity={characterActivity}
          data-working={working}
          data-agenda={!!signals.next}
          data-new-todo={signals.todoPulse}
          aria-label="打开考拉会话"
          title="打开考拉会话"
          aria-haspopup="menu"
          onContextMenu={(event) => {
            event.preventDefault();
            void openMenu();
          }}
          aria-expanded={menuOpen}
          onPointerEnter={(event) => {
            if (event.pointerType !== 'touch') setHovered(true);
          }}
          disabled={!host.state || isOpening}
          aria-busy={isOpening}
          onClick={(event) => {
            if (event.detail > 0 && suppressClick.current) return;
            void openConversation();
          }}
          onKeyDown={(event) => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              void openMenu();
              return;
            }
            const direction = (
              {
                ArrowLeft: 'left',
                ArrowRight: 'right',
                ArrowUp: 'up',
                ArrowDown: 'down'
              } as const
            )[event.key as 'ArrowLeft'];
            if (direction) {
              event.preventDefault();
              void host.command({ action: 'move', direction });
            }
          }}
        >
          <CompanionAvatar />
          <span className="companion-ear-light companion-ear-light-left" aria-hidden />
          <span className="companion-ear-light companion-ear-light-right" aria-hidden />
          {host.state?.quiet && (
            <BellOff className="companion-character-quiet" size={13} aria-hidden />
          )}
        </button>
        <div
          className="companion-signals"
          aria-label="考拉状态"
          hidden={!(hovered || keyboardFocus) || menuOpen || dragging}
        >
          <button
            className="companion-signal companion-signal-running"
            data-active={working}
            aria-label={runningIds.length ? `${runningIds.length} 个会话正在执行` : undefined}
            onClick={() => open(runningIds.length === 1 ? `/session/${runningIds[0]}` : '/')}
          >
            <span className="companion-status-light" aria-hidden />
            <span>
              {runningIds.length
                ? `${runningIds.length} 个会话执行中`
                : !user?.accountId
                  ? '账号未连接'
                  : signals.runningReady
                    ? '暂无执行会话'
                    : signals.loading
                      ? '读取执行状态…'
                      : '执行状态读取失败'}
            </span>
          </button>
          <button
            className="companion-signal companion-signal-agenda"
            data-active={!!signals.next}
            aria-label={signals.next ? '查看邻近日程' : undefined}
            title={signals.next?.title}
            onClick={() =>
              open(signals.next ? `/session/agenda?event=${signals.next.id}` : '/session/agenda')
            }
          >
            <CalendarClock size={15} aria-hidden />
            <span className="companion-signal-copy">
              <span>
                {signals.next
                  ? `${signals.minutesUntil || '不到 1'} 分钟后`
                  : signals.agendaReady
                    ? '暂无邻近日程'
                    : signals.loading
                      ? '读取日程…'
                      : '日程未连接'}
              </span>
              {signals.next && <strong>{signals.next.title}</strong>}
            </span>
          </button>
          <button
            className="companion-signal companion-signal-todos"
            data-active={signals.todoCount > 0}
            data-new={signals.newTodo}
            data-pulse={signals.todoPulse}
            aria-label={`查看待办，已读取 ${signals.todoCount} 项${signals.partialTodos ? '，还有未读取事项' : ''}`}
            onClick={async () => {
              const result = await host.command({ action: 'open', route: '/?homeTab=todos' });
              if (result) signals.acknowledgeTodos();
            }}
          >
            <ListTodo size={15} aria-hidden />
            <span>
              {signals.newTodo
                ? `新增 ${signals.newTodoCount} 项 · 待办 ${signals.todoCount}${signals.partialTodos ? '+' : ''}`
                : signals.todoCount
                  ? `${signals.todoCount}${signals.partialTodos ? '+' : ''} 项待办`
                  : signals.partialTodos
                    ? '待办未读取完整'
                    : signals.todosReady
                      ? '暂无待办'
                      : signals.loading
                        ? '读取待办…'
                        : '待办未连接'}
            </span>
          </button>
          {host.state?.quiet && <span className="companion-quiet-label">免打扰</span>}
          {signals.unavailable && (
            <button className="companion-signal-retry" onClick={() => void signals.retry()}>
              状态读取失败 · 重试
            </button>
          )}
        </div>
        {(host.error || openError) && (
          <span className="companion-mini-error" role="alert">
            {openError || '操作失败，点击重试'}
          </span>
        )}
      </div>
    </main>
  );
}
