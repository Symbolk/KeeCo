import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Popover } from '@keeco/components/basic';
import { Check, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import type { OfficeInspectResult } from '../api/office';
import { OfficeProposalChanges } from './OfficeProposalChanges';

export interface OfficeInlineProposal {
  proposalId: string;
  before?: OfficeInspectResult;
  after: OfficeInspectResult;
  changeCount: number;
  decisionDisabled: boolean;
  rejectDisabled?: boolean;
  onConfirm: () => void;
  onConfirmChange?: (indexes: number[]) => void;
  onReject: () => void;
}

export function wordProposalPartialIndexes(
  candidate: OfficeInspectResult,
  changeKey: string
): number[] | undefined {
  if (candidate.kind !== 'docx' || !changeKey.startsWith('word:')) return undefined;
  const commands = candidate.commands;
  if (!commands || commands.length < 2 || commands.length > 100) return undefined;
  const localTypes = new Set([
    'replaceTextRange',
    'setTextBody',
    'setParagraphStyle',
    'setRunStyle'
  ]);
  if (
    !commands.every(
      (command) =>
        localTypes.has(command.type) &&
        typeof command.blockId === 'string' &&
        command.blockId.length > 0
    )
  )
    return undefined;
  const blockId = changeKey.slice('word:'.length);
  const indexes = commands.flatMap((command, index) =>
    command.blockId === blockId ? [index] : []
  );
  return indexes.length > 0 && indexes.length < commands.length ? indexes : undefined;
}

export function sheetProposalPartialIndexes(
  candidate: OfficeInspectResult,
  changeKey: string
): number[] | undefined {
  if (candidate.kind !== 'xlsx' || !changeKey.startsWith('cell:')) return undefined;
  const commands = candidate.commands;
  if (!commands || commands.length < 2 || commands.length > 100) return undefined;
  const [, sheetId, cell] = changeKey.split(':');
  if (!sheetId || !cell) return undefined;
  const canonicalKey = `cell:${sheetId}:${cell.toUpperCase()}`;
  if (candidate.partialCommandGroups) {
    const group = candidate.partialCommandGroups[canonicalKey];
    return group?.length &&
      group.length < commands.length &&
      group.every((index) => Number.isSafeInteger(index) && index >= 0 && index < commands.length)
      ? group
      : undefined;
  }
  // Legacy proposals predate dependency groups. Only their value-only batches
  // can be offered as independent cells; formulas stay whole-proposal.
  if (
    !commands.every(
      (command) =>
        command.type === 'setTableCell' &&
        typeof command.sheetId === 'string' &&
        command.sheetId.length > 0 &&
        typeof command.cell === 'string' &&
        command.cell.length > 0
    )
  )
    return undefined;
  const indexes = commands.flatMap((command, index) =>
    command.sheetId === sheetId && (command.cell as string).toUpperCase() === cell.toUpperCase()
      ? [index]
      : []
  );
  return indexes.length > 0 && indexes.length < commands.length ? indexes : undefined;
}

export function OfficeInlineProposalReview({
  changeKey,
  label,
  compact = false,
  proposal
}: {
  changeKey: string;
  label: string;
  compact?: boolean;
  proposal: OfficeInlineProposal;
}) {
  const [open, setOpen] = useState(false);
  const partialIndexes = proposal.onConfirmChange
    ? (wordProposalPartialIndexes(proposal.after, changeKey) ??
      sheetProposalPartialIndexes(proposal.after, changeKey))
    : undefined;
  const relatedCells =
    changeKey.startsWith('cell:') &&
    partialIndexes?.some((index) => {
      const command = proposal.after.commands?.[index];
      return (
        command?.sheetId !== changeKey.split(':')[1] ||
        String(command?.cell).toUpperCase() !== changeKey.split(':')[2]?.toUpperCase()
      );
    });
  const relatedCellLabels = relatedCells
    ? [
        ...new Set(
          partialIndexes?.flatMap((index) => {
            const command = proposal.after.commands?.[index];
            if (
              typeof command?.sheetId !== 'string' ||
              typeof command.cell !== 'string' ||
              `cell:${command.sheetId}:${command.cell.toUpperCase()}` ===
                `cell:${changeKey.split(':')[1]}:${changeKey.split(':')[2]?.toUpperCase()}`
            )
              return [];
            const sheet = proposal.after.sheets?.find((item) => item.sheetId === command.sheetId);
            return [`${sheet?.name || command.sheetId} ${command.cell.toUpperCase()}`];
          }) ?? []
        )
      ]
    : [];
  return (
    <Popover
      trigger="click"
      placement={compact ? 'top' : 'rightTop'}
      destroyOnHidden
      open={open}
      onOpenChange={setOpen}
      classNames={{ root: 'office-float-overlay office-inline-proposal-overlay' }}
      content={
        <section className="office-inline-proposal-panel" aria-label={`${label}的 AI 修改`}>
          <header>
            <span className="office-inline-proposal-emblem" aria-hidden>
              <Sparkles size={15} />
            </span>
            <div>
              <strong>{label}</strong>
              <small>AI 修改待核对 · 提案尚未写入文档</small>
            </div>
          </header>
          <OfficeProposalChanges
            before={proposal.before}
            after={proposal.after}
            stale={false}
            changeKey={changeKey}
          />
          {proposal.changeCount > 1 ? (
            <Disclosure className="office-inline-proposal-all">
              <Disclosure.Summary>查看提案全部 {proposal.changeCount} 处变化</Disclosure.Summary>
              <OfficeProposalChanges
                before={proposal.before}
                after={proposal.after}
                stale={false}
              />
            </Disclosure>
          ) : null}
          {relatedCellLabels.length > 0 ? (
            <p className="office-inline-proposal-related">
              此操作还将采纳{relatedCellLabels.slice(0, 4).join('、')}
              {relatedCellLabels.length > 4 ? ` 等 ${relatedCellLabels.length} 个关联单元格` : ''}。
            </p>
          ) : null}
          {proposal.decisionDisabled ? (
            <p className="office-inline-proposal-hint">先保存或撤销当前编辑，再处理这份提案。</p>
          ) : null}
          <footer>
            {partialIndexes ? (
              <ControlButton
                htmlType="button"
                className="is-partial"
                disabled={proposal.decisionDisabled}
                onClick={() => {
                  setOpen(false);
                  proposal.onConfirmChange?.(partialIndexes);
                }}
              >
                <Check size={13} aria-hidden />
                {relatedCells
                  ? '采纳此单元格及关联修改'
                  : changeKey.startsWith('cell:')
                    ? '仅采纳此单元格'
                    : '仅采纳此段落'}
              </ControlButton>
            ) : null}
            <ControlButton
              htmlType="button"
              disabled={proposal.rejectDisabled ?? proposal.decisionDisabled}
              onClick={() => {
                setOpen(false);
                proposal.onReject();
              }}
            >
              <X size={13} aria-hidden />
              不采用整份提案
            </ControlButton>
            <ControlButton
              htmlType="button"
              className="is-primary"
              disabled={proposal.decisionDisabled}
              onClick={() => {
                setOpen(false);
                proposal.onConfirm();
              }}
            >
              <Check size={13} aria-hidden />
              采纳整份提案
            </ControlButton>
          </footer>
        </section>
      }
    >
      <ControlButton
        htmlType="button"
        className={`office-inline-proposal-trigger${compact ? ' is-compact' : ''}`}
        aria-label={`查看${label}的 AI 修改`}
        aria-expanded={open}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <Sparkles size={compact ? 12 : 13} aria-hidden />
        {compact ? null : <span>查看 AI 修改</span>}
      </ControlButton>
    </Popover>
  );
}
