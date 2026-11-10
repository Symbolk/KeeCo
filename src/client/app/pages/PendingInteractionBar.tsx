import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ArrowUp, LoaderCircle, Square } from 'lucide-react';
import { collaborationInteractionAnchor } from './CollaborationRunMessages';
import { openCollaborationTranscriptDetails } from './collaborationTranscriptNavigation';
import './PendingInteractionBar.css';

/**
 * Composer-side pointer for a human interaction that lives inline in the
 * transcript. Decisions stay at the owning row; stopping remains available
 * while approval or additional input is pending.
 */
export function PendingInteractionBar({
  kind,
  interactionId,
  agentName,
  pending,
  onStop,
  stopPending = false,
  stopDisabled = false
}: {
  kind: 'approval' | 'input';
  interactionId: string;
  agentName?: string;
  pending?: boolean;
  onStop?: () => void;
  stopPending?: boolean;
  stopDisabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const label =
    kind === 'approval'
      ? '等待你的批准'
      : agentName
        ? `等待你补充信息 · ${agentName}`
        : '等待你补充信息';
  return (
    <div className="agent-pending-interaction-bar" role="status" aria-label={label}>
      {pending ? (
        <LoaderCircle className="agent-home-spin" size={14} aria-hidden />
      ) : (
        <span className="agent-pending-interaction-dot" aria-hidden />
      )}
      <span className="agent-pending-interaction-label">{label}</span>
      <ControlButton
        htmlType="button"
        onClick={() => jumpToInteraction(interactionId)}
        aria-label={interfaceCopy('{{v0}}，定位到对应消息', { v0: label })}
      >
        <ArrowUp size={13} aria-hidden />
        {interfaceCopy('定位')}
      </ControlButton>
      {onStop ? (
        <ControlButton
          htmlType="button"
          className="agent-pending-interaction-stop"
          aria-label={
            stopPending ? interfaceCopy('正在停止当前执行') : interfaceCopy('停止当前执行')
          }
          disabled={stopDisabled || stopPending}
          onClick={onStop}
        >
          {stopPending ? (
            <LoaderCircle className="agent-home-spin" size={13} aria-hidden />
          ) : (
            <Square size={12} aria-hidden />
          )}
          {stopPending ? interfaceCopy('正在停止') : interfaceCopy('停止')}
        </ControlButton>
      ) : null}
    </div>
  );
}

export function jumpToInteraction(interactionId: string): void {
  const node = document.getElementById(collaborationInteractionAnchor(interactionId));
  if (!node) return;
  openCollaborationTranscriptDetails(node);
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  node.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  node.classList.remove('is-jump-target');
  // Force a reflow so the pulse replays on repeated jumps.
  void node.offsetWidth;
  node.classList.add('is-jump-target');
  const focusable = node.querySelector<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
  );
  focusable?.focus({ preventScroll: true });
}
