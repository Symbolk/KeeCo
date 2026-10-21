import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, ListTodo, MessageCircle, Play } from 'lucide-react';
import type { SessionTaskMode } from '@keeco/contracts';
import { Popover } from '@keeco/components/basic';
import './TaskModeControl.css';

const modes = [
  { id: 'ask', name: '问答', description: '读取资料、理解代码，不修改项目', Icon: MessageCircle },
  { id: 'plan', name: '计划', description: '调查并整理实施方案，等待你审阅', Icon: ListTodo },
  { id: 'execute', name: '执行', description: '按当前权限实施并验证结果', Icon: Play }
] as const;

export interface TaskModeSelection {
  value: SessionTaskMode;
  disabledReason?: string;
  onChange: (mode: SessionTaskMode) => void;
}

export function TaskModeControl({ control }: { control: TaskModeSelection }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const selected = modes.find((mode) => mode.id === control.value) ?? modes[2];
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
  return (
    <Popover
      open={open && !control.disabledReason}
      onOpenChange={setOpen}
      trigger="click"
      placement="topLeft"
      arrow={false}
      getPopupContainer={() => document.body}
      content={
        <div className="task-mode-menu" ref={menu} onKeyDown={keyDown}>
          <p>任务方式 · 下次发送生效</p>
          <div role="menu" aria-label="任务方式">
            {modes.map(({ id, name, description, Icon }) => (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={control.value === id}
                onClick={() => {
                  control.onChange(id);
                  close();
                }}
              >
                <Icon size={16} aria-hidden />
                <span>
                  <b>{name}</b>
                  <small>{description}</small>
                </span>
                {control.value === id ? <Check size={16} aria-hidden /> : null}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <button
        ref={trigger}
        type="button"
        className="task-mode-trigger"
        aria-label={`任务方式：${selected.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={control.disabledReason ?? selected.description}
        disabled={Boolean(control.disabledReason)}
      >
        <selected.Icon size={16} aria-hidden />
        <span>{selected.name}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
    </Popover>
  );
}
