import { Bot, ChevronRight } from 'lucide-react';
import { useCallback, useId, useRef, useState } from 'react';
import type { AuthUser } from '@keeco/shared/auth/AuthContext';
import { Button, ListItemButton } from '@keeco/components/basic';
import { PickerPopover, PickerPopoverDialog } from '@keeco/components/basic/PickerPopover';
import { ConversationContentButton } from '@keeco/components/advanced/ConversationContent';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { decodeCallValue, record } from './callPresentation';
import { discussionAuthor } from './discussionAuthor';
import { type SessionAgentMember } from './memberConversation';
import type { SessionViewState } from './sessionReducer';

const labels: Record<string, string> = {
  pending: '等待调度',
  dispatched: '已派发',
  waiting_question: '等待答复',
  awaiting_resolution: '等待处理',
  settled: '已完成',
  succeeded: '已完成',
  failed: '失败',
  canceled: '已停止',
  cancelled: '已停止',
  running: '进行中',
  invalid: '结果校验未通过'
};

export const memberStatusLabel = (status: string) => interfaceCopy(labels[status] ?? '状态未知');

export interface MemberActivityRow {
  key: string;
  name: string;
  source: string;
  task: string;
  status: string;
}

export function memberActivityRows(
  members: readonly SessionAgentMember[],
  state: SessionViewState,
  viewer?: AuthUser | null
): MemberActivityRow[] {
  if (!members.length) return [];
  const names = new Map(
    members.map((member, index) => [
      member,
      member.name === interfaceCopy('协作成员')
        ? interfaceCopy('协作成员 {{v0}}', { v0: index + 1 })
        : member.name
    ])
  );
  const actorName = (id: string) => {
    if (viewer && [viewer.id, viewer.ownerId, viewer.accountId].includes(id))
      return interfaceCopy('你');
    for (const item of Object.values(state.items)) {
      const signature = discussionAuthor(item);
      if (signature?.id === id && signature.name) return signature.name;
      const profile = record(record(item.payload)?.agentProfile);
      if (profile?.agentId === id && typeof profile.name === 'string') return profile.name;
    }
    return id;
  };
  const origin = (member: SessionAgentMember) => {
    const p = record(member.item.payload);
    const source = record(p?.participation);
    if (source?.kind === 'self') return interfaceCopy('主动加入');
    if (source?.kind === 'assigned' && typeof source.actorId === 'string')
      return interfaceCopy('由{{v0}}分配', { v0: actorName(source.actorId) });
    // Previous native hosts embedded the actual issuing Run in the idempotency key.
    const oldTool =
      !source &&
      member.parentRunId &&
      typeof p?.delegationId === 'string' &&
      p.delegationId.startsWith('delegation:' + member.parentRunId + ':');
    if ((source?.kind === 'delegated' && source.runId === member.parentRunId) || oldTool) {
      const parent = members.find((m) => m.runId && m.runId === member.parentRunId);
      const depth = source?.depth ?? record(decodeCallValue(p?.detail))?.depth;
      const name = parent ? names.get(parent) : depth === 1 ? 'KeeCo' : undefined;
      if (name) return interfaceCopy('由{{v0}}委派', { v0: name });
    }
    return interfaceCopy('来源未记录');
  };
  const rows = new Map<string, MemberActivityRow>();
  for (const member of members) {
    const key = member.participantKey ?? member.item.itemId;
    rows.set(key, {
      key,
      name: names.get(member)!,
      task: member.task,
      status: member.state,
      source: rows.get(key)?.source ?? origin(member)
    });
  }
  return [...rows.values()];
}

type OpenMember = (key: string, name: string) => void;

export function MemberJoinCard({ row, onOpen }: { row: MemberActivityRow; onOpen: OpenMember }) {
  const description = useId();
  const status = memberStatusLabel(row.status);
  const activity =
    row.source === interfaceCopy('主动加入')
      ? row.source
      : [interfaceCopy('加入协作'), row.source].join(' · ');
  return (
    <ConversationContentButton
      kind="file"
      className="sess-file-card sess-member-join"
      title={status}
      aria-describedby={description}
      aria-label={interfaceCopy('查看{{v0}}的会话', { v0: row.name })}
      onClick={() => onOpen(row.key, row.name)}
    >
      <span className="sess-file-line">
        <span className="sess-artifact-glyph">
          <Bot size={16} aria-hidden />
        </span>
        <span className="sess-file-text">
          <span className="sess-member-join-heading">
            <span className="sess-file-name">{row.name}</span>
            <span className="sess-member-status" data-status={row.status} aria-hidden />
          </span>
          <span className="sess-file-meta" id={description}>
            {activity}
            <span className="sess-sr-only"> · {status}</span>
          </span>
        </span>
        <ChevronRight size={15} className="sess-file-chevron" aria-hidden />
      </span>
    </ConversationContentButton>
  );
}

export default function CollaborationActivity({
  rows,
  onOpen,
  onLoadOlder
}: {
  rows: readonly MemberActivityRow[];
  onOpen: OpenMember;
  onLoadOlder?: (() => void) | undefined;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const rosterId = useId();
  const trigger = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const firstRow = useRef<HTMLButtonElement>(null);
  const focusList = useRef(false);
  const focusFirstRow = useCallback(() => {
    const row = firstRow.current;
    if (row && focusList.current) {
      row.focus();
      focusList.current = row.ownerDocument.activeElement !== row;
    }
  }, []);
  const attachFirstRow = useCallback(
    (row: HTMLButtonElement | null) => {
      firstRow.current = row;
      if (open) focusFirstRow();
    },
    [open, focusFirstRow]
  );
  if (!rows.length) return null;
  const list = (
    <PickerPopoverDialog
      className="sess-member-roster"
      id={rosterId}
      aria-label={interfaceCopy('参与智能体')}
      onDismiss={() => {
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <ul aria-label={interfaceCopy('参与智能体')}>
        {rows.map(({ key, name, task, status, source }, index) => (
          <li key={key}>
            <ListItemButton
              variant="navigation"
              ref={index === 0 ? attachFirstRow : undefined}
              onClick={() => {
                setOpen(false);
                onOpen(key, name);
              }}
              aria-label={interfaceCopy('查看{{v0}}的会话', { v0: name })}
            >
              <span className="sess-member-row">
                <Bot size={16} aria-hidden />
                <span className="sess-member-copy">
                  <span className="sess-member-byline">
                    <strong>{name}</strong>
                    <span className="sess-member-source" title={source}>
                      {source}
                    </span>
                  </span>
                  <span className="sess-member-task" title={task}>
                    {task}
                  </span>
                </span>
                <span className="sess-member-status" data-status={status}>
                  {memberStatusLabel(status)}
                </span>
                <ChevronRight size={14} aria-hidden />
              </span>
            </ListItemButton>
          </li>
        ))}
      </ul>
      {onLoadOlder && (
        <Button size="small" onClick={onLoadOlder}>
          {interfaceCopy('加载更早记录')}
        </Button>
      )}
    </PickerPopoverDialog>
  );
  return (
    <div className="sess-member-count">
      <PickerPopover
        open={open}
        onOpenChange={(visible) => {
          if (!visible) focusList.current = false;
          setOpen(visible);
        }}
        overlaySize="standard"
        placement="topLeft"
        afterOpenChange={(visible) => {
          if (visible) focusFirstRow();
        }}
        trigger={['hover', 'click']}
        content={list}
      >
        <Button
          size="small"
          aria-label={interfaceCopy('参与智能体 {{v0}}', { v0: rows.length })}
          ref={trigger}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? rosterId : undefined}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
            if (['ArrowDown', 'Enter', ' '].includes(e.key)) {
              e.preventDefault();
              if (open) firstRow.current?.focus();
              else {
                focusList.current = true;
                setOpen(true);
              }
            }
          }}
        >
          <Bot size={16} aria-hidden />
          <span>{rows.length}</span>
        </Button>
      </PickerPopover>
    </div>
  );
}
