import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { transcriptPolicy } from './sessionTranscriptPolicy';
import { AuthContext } from '@keeco/shared/auth/AuthContext';
import { DecisionMarker, DecisionMarkers } from '../kee/DecisionMarker';
import { discussionAuthor } from './discussionAuthor';
import { memberActivityRows, MemberJoinCard } from './CollaborationActivity';
import { withMemberArrivals, type SessionAgentMember } from './memberConversation';
import { planSummary } from '@keeco/components/advanced/conversation/dsh/plan-summary';
import { ReasoningRow } from '@keeco/components/advanced/conversation/dsh/ReasoningRow';
import { DisclosureRow } from '@keeco/components/advanced/conversation/dsh/DisclosureRow';
import { useSessionDisclosure } from '@keeco/components/advanced/conversation/useSessionDisclosure';
import {
  providerFailure,
  isToolRecoveryExhausted,
  knownFailureText,
  modelFailureText,
  toolFailureText
} from './executionFailure';
import { callFamily, record, savedPageMessages } from './callPresentation';
import type { SessionTimelineEntry } from '@keeco/shared/pluginUI/session';
import { remoteSessionLink, useRemoteSession } from './SessionAccess';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { sessionModelRouteSchema } from '@keeco/contracts';
import { ModelRoutingDecisionRow } from '@keeco/plugins/model-routing/client';
import type { DeliveryMedia } from './SessionMedia';
import { PluginDeliveryMessage } from './PluginDeliveryMessage';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { GoalCompletion } from './GoalCompletion';
import { externalActivityName } from './callPresentation';
import { MessageActionButton } from '@keeco/components/advanced/MessageActionButton';
import { copyTextToClipboard } from '@keeco/components/basic';
import {
  Button as ActionButton,
  CopyButton as CopyTextButton
} from '@keeco/components/basic/Controls';
import {
  ConversationDisclosure as Disclosure,
  ConversationContentButton
} from '@keeco/components/advanced/ConversationContent';
/**
 * 统一 Session — SessionTimeline: the natural-alternation timeline (US10;
 * UX §5). Renders semantic items from the ONE session view store — user
 * user messages, agent replies with live preview fragments, calls (RunTree),
 * answered questions, artifacts, plans, surfaces and notices — never
 * a second message list. Scroll-follow stays pinned within 96px of the
 * bottom; anything further shows the 有新内容 affordance and never yanks the
 * reading anchor.
 */

import type { JSX, ReactNode } from 'react';
import type { ConnectionInteractionView } from '@keeco/contracts';

import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  ConversationAssembler,
  ConversationRegistry,
  type ConversationDefinition
} from '@keeco/session/conversation';
import { ProcessNodeContent } from './ProcessNodeContent';
import { PluginProcessRow } from './PluginProcessRow';
import { sessionPluginRows } from './pluginSessionModel';
import {
  ArrowDown,
  CircleAlert,
  Check,
  Copy,
  Split,
  ListChecks,
  Target,
  Loader2,
  Undo2
} from 'lucide-react';
import RunTree from './RunTree';
import SessionNavigation, { type SessionNavigationEntry } from './SessionNavigation';
import { parallelDelegations, presentCall, directCallChildren } from './callPresentation';
import ProcessDisclosure from './ProcessDisclosure';
import ConversationProcessFlow from './ConversationProcessFlow';
import { SessionUserBubble, SessionUserMessage } from './SessionUserBubble';
import {
  LiveElapsed,
  liveTaskStatus,
  ToolDraftCard,
  TurnLiveStatus,
  TurnTokenUsage,
  turnRuntimeInfo
} from './LiveActivity';
import {
  presentationEntries,
  assembleSessionConversation,
  turnAgentProfile,
  liveRootRunId,
  runInputStartTimes,
  timeOf,
  type PresentationEntry,
  type TimelineEntry,
  type TurnEntry
} from './timelinePresentation';
import SurfaceRenderer from '../genui/SurfaceRenderer';
import { HostQuestionReply } from './dsh/HostQuestionReply';
import { QuestionResultSequence } from './QuestionResultSequence';
import { ApprovalResult } from '../genui/ApprovalResult';
import { approvalResultStatus } from '../genui/approvalPresentation';
import { decisionSummary } from '../genui/decisionPresentation';
import HumanDecisionPanel from '../genui/HumanDecisionPanel';
import SkillUpgradeItem from './SkillUpgradeItem';
import ReplyFeedback from './ReplyFeedback';
import { completedReplyRun } from './productTaskObservations';
import { goalStatusLabels, goalAttentionText } from './goalPresentation';
import { taskHandoffLabel, taskHandoffOf } from './taskHandoff';
import SessionMessageText from './SessionMessageText';
import { SessionAttachmentGroup } from './SessionAttachment';
import {
  SessionMessagePlugins,
  SessionMessageApplications
} from './applications/SessionMessageApplications';
import { ArtifactCard } from './ArtifactCard';
import { TurnProjectFiles, useTurnProjectFiles, type ProjectFileAction } from './TurnProjectFiles';
import type { OpenSessionArtifact } from './useOpenSessionArtifact';
import { SessionResourceName } from './SessionResourceName';
import { useStreamReveal } from './useStreamReveal';
import { firstTimelineEdgeAfter } from './sessionScrollGeometry';
import type { UseSessionViewResult } from './useSessionView';
import { orderedItems, previewText, previewPhase, type SessionViewState } from './sessionReducer';
import type {
  SessionForkOriginView,
  SessionItemView,
  SessionSurfaceView,
  SessionView
} from './types';

/** `after` continues from a settled reply; `before` rewrites the message in a new session. */
export interface BranchFrom {
  inputSeq: number;
  placement: 'after' | 'before';
  text?: string;
}

interface SessionTimelineProps {
  /** Compact assistant entry: current exchange and results; full history remains in the main session. */
  presentation?: 'full' | 'assistant' | 'member';
  /** Participants whose admissions open a member conversation. */
  collaboration?:
    | { members: readonly SessionAgentMember[]; onOpen: (key: string, name: string) => void }
    | undefined;
  /** The host summarizes the running checklist in its status row, so a turn omits it. */
  hoistLivePlan?: boolean;
  /** An existing task that continues alongside the conversation; presentation only. */
  backgroundRunIds?: readonly string[];
  connectionRequests?: readonly ConnectionInteractionView[];
  supplementalEntries?: readonly SessionTimelineEntry[];
  processDefinitions?: readonly ConversationDefinition[];
  renderInteraction?: (itemId: string) => ReactNode;
  /** Whether plugins may show their own view below a call row. */
  callExtensions?: boolean;
  openBrowserResource?: (resourceId: string) => Promise<void>;
  agentProfile?: { name: string; avatarUrl?: string };
  children?: ReactNode;
  /** Renders the scroll hint and active run timer above the composer. */
  tail?: (
    scrollHint: ReactNode,
    runningTurn?: Pick<TurnEntry, 'key' | 'startedAt' | 'runStartedAt' | 'runIds'>
  ) => ReactNode;
  state: SessionViewState;
  draft: boolean;
  sessionKey?: string;
  bottomRequest?: number;
  inheritedMessages?: SessionForkOriginView['messages'];
  showForkOrigin?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  olderHistoryFailed?: boolean;
  onLoadOlder?: UseSessionViewResult['loadOlder'];
  onSurfaceApplied: () => void;
  /** Opens a file in the artifact panel. */
  onOpenArtifact?: (resourceId: string, versionRef: string, mode?: 'snapshot') => void;
  onContinueRead?: (callId: string) => Promise<void>;
  onBranch?: (from: BranchFrom) => void;
  onRestore?: (inputSeq: number) => void;
  restoring?: number;
  restoreDisabled?: boolean;
  /** The branch being created, as `${placement}:${inputSeq}`. */
  branching?: string;
  onOpenSession?: (sessionId: string) => void;
}

interface ItemPayload {
  callId?: string;
  title?: string;
  kind?: string;
  goalId?: string;
  attention?: import('@keeco/contracts').SessionGoalAttention | null;
  completion?: import('@keeco/contracts').SessionGoalCompletion | null;
  origin?: string;
  runId?: string;
  enterpriseProvided?: boolean;
  decision?: Parameters<typeof decisionSummary>[0];
  memory?: { callItemId: string };
  attachmentVersionIds?: string[];
  applications?: unknown;
  plugins?: unknown;
  pluginDelivery?: DeliveryMedia;
  applicationDelivery?: DeliveryMedia;
  /** The structured copy a plugin delivered beside its Markdown text. */
  document?: unknown;
  excerpt?: string;
  inputSeq?: number;
  rejected?: boolean;
  retrying?: boolean;
  sourceRevisionChanged?: boolean;
  collaborationSourcesChanged?: boolean;
  collaborationSourceRevisions?: {
    kind: 'project-file' | 'office-document';
    from: number;
    to: number;
  }[];
  reason?: string;
  summary?: string;
  objective?: string;
  steps?: { text: string; status: string }[];
  text?: string;
  outputLength?: number;
  reasoning?: string;
  reasoningSummary?: string;
  phase?: string;
  question?: string;
  answeredBy?: { id: string };
  answer?: string;
  surface?: SessionSurfaceView;
  surfaceId?: string;
  resourceId?: string;
  versionRef?: string;
  digest?: string;
  status?: string;
  skillUpgradeId?: string;
  failure?: { code?: string; message?: string; retryCount?: number } | null;
  lastEventType?: string;
  modelMessageProjection?: boolean;
  interrupted?: boolean;
  externalActivity?: { provider: string; evidence: string };
  truncated?: boolean;
  blocking?: string;
  stopEpoch?: number;
  // Delivery manifests (one stable item per manifest; partial receipts honest).
  manifestId?: string;
  items?: { resourceId: string; versionRef: string; digest: string }[];
  targets?: { targetId: string; kind: string; destination: string }[];
  receipts?: { targetId: string; outcome: string }[];
  // Resource notices: links and content relations.
  relation?: string;
  fromContentRef?: string;
  toContentRef?: string;
  staled?: boolean;
  linkId?: string;
}

const payloadOf = (item: SessionItemView): ItemPayload =>
  (item.payload && typeof item.payload === 'object' ? item.payload : {}) as ItemPayload;

function savedReadCallId(payload: ItemPayload, items: readonly SessionItemView[]) {
  const savedRead =
    payload.failure?.code === 'recovery_unavailable' &&
    payload.runId &&
    items.findLast((candidate) => {
      if (candidate.kind !== 'call' || payloadOf(candidate).runId !== payload.runId) return false;
      const call = presentCall(candidate.payload);
      return (
        call.identity === 'browser.read' &&
        call.status === 'succeeded' &&
        typeof record(call.output)?.text === 'string' &&
        !!record(call.output)?.text &&
        !!payloadOf(candidate).callId
      );
    });
  return savedRead ? payloadOf(savedRead).callId : undefined;
}

function retainsFailedWork(item: SessionItemView, items: readonly SessionItemView[]): boolean {
  const payload = payloadOf(item);
  if (
    payload.status !== 'failed' ||
    (payload.lastEventType !== 'run.settled' && !payload.modelMessageProjection)
  )
    return false;
  return (
    !!modelFailureText(payload) || (!knownFailureText(payload) && !savedReadCallId(payload, items))
  );
}

function isTaskBlockSettlement(item: SessionItemView, items: readonly SessionItemView[]) {
  const { status, lastEventType, failure, runId } = payloadOf(item);
  if (status !== 'failed' || lastEventType !== 'run.settled' || !runId) return false;
  if (failure?.code === 'task_blocked') return true;
  if (failure?.code !== 'bridge_settled_failed') return false;
  // Older bridge records used a generic code for both a reported block and an
  // execution fault. Match the block against the recorded summary.
  return items.some((candidate) => {
    if (candidate.kind !== 'call' || payloadOf(candidate).runId !== runId) return false;
    const call = presentCall(candidate.payload);
    const result = record(call.output);
    return (
      call.identity === 'agent.finish' &&
      call.status === 'succeeded' &&
      result?.status === 'blocked' &&
      typeof result.summary === 'string' &&
      (!failure.message || failure.message.trim() === result.summary.trim())
    );
  });
}

function ModelFailureNotice({ item }: { item: SessionItemView }) {
  const payload = payloadOf(item);
  const description = modelFailureText(payload) ?? interfaceCopy('这次回复未完成');
  const code = providerFailure(payload)?.code;
  const retryCount = payload.failure?.retryCount;
  const exhausted = retryCount && code !== 'provider_quota_exceeded';
  return (
    <div
      className={exhausted ? 'sess-model-error sess-model-status' : 'sess-model-error'}
      role="status"
    >
      <CircleAlert size={14} strokeWidth={1.7} aria-hidden />
      <span>
        {description}
        {retryCount && code === 'connected_model_unavailable'
          ? ` ${interfaceCopy('已自动重试 {{v0}} 次。', { v0: retryCount })}`
          : null}
      </span>
    </div>
  );
}

function FailureMessage({
  item,
  onContinueRead,
  items
}: {
  item: SessionItemView;
  onContinueRead?: ((callId: string) => Promise<void>) | undefined;
  items: readonly SessionItemView[];
}): JSX.Element | null {
  useInterfaceLanguage();
  const [copyFailed, setCopyFailed] = useState(false);
  const payload = payloadOf(item);
  const toolRecovery = isToolRecoveryExhausted(payload);
  const failedItem =
    toolRecovery && payload.runId
      ? items.findLast((candidate) => {
          if (candidate.kind !== 'call' || payloadOf(candidate).runId !== payload.runId)
            return false;
          const call = presentCall(candidate.payload);
          return call.category !== 'model' && call.status === 'failed';
        })
      : undefined;
  const failedCall = failedItem ? presentCall(failedItem.payload) : undefined;
  const toolReason =
    failedCall &&
    (failedCall.publicFailure ?? toolFailureText(failedCall.error, failedCall.failureCode));
  const [continuing, setContinuing] = useState(false);
  const [continueError, setContinueError] = useState('');
  const savedCallId = savedReadCallId(payload, items);
  const reason = toolReason ?? knownFailureText(payload);
  const description = savedCallId
    ? interfaceCopy('已读取的网页内容已保留。')
    : failedCall && reason
      ? interfaceCopy('{{v0}} · {{v1}}', { v0: failedCall.label, v1: reason })
      : (reason ?? interfaceCopy('这次回复未完成'));
  const title = savedCallId
    ? interfaceCopy('回复生成中断')
    : toolRecovery
      ? interfaceCopy('操作重试已停止')
      : undefined;
  const code = failedCall?.failureCode ?? providerFailure(payload)?.code ?? payload.failure?.code;
  const diagnostic = [
    interfaceCopy('错误标识：{{v0}}', {
      v0: code && /^[a-zA-Z0-9_.:-]{1,100}$/.test(code) ? code : interfaceCopy('未记录')
    }),
    ...(payload.runId ? [interfaceCopy('运行 ID：{{v0}}', { v0: payload.runId })] : [])
  ].join('\n');
  const copyButton = (
    <CopyTextButton
      className="sess-failure-copy"
      value={`${description}\n${diagnostic}`}
      onCopied={() => setCopyFailed(false)}
      onCopyError={() => setCopyFailed(true)}
    >
      {copyFailed ? interfaceCopy('复制失败，再试一次') : interfaceCopy('复制问题信息')}
    </CopyTextButton>
  );
  return (
    <div className="sess-failure">
      <div role="status" className="sess-failure-content">
        <div className="sess-failure-heading">
          <CircleAlert size={16} strokeWidth={1.7} aria-hidden />
          <span>{title ?? description}</span>
        </div>
        {title && <p className="sess-failure-description">{description}</p>}
      </div>
      {savedCallId && onContinueRead ? (
        <ActionButton
          size="small"
          disabled={continuing}
          onClick={async () => {
            setContinuing(true);
            setContinueError('');
            try {
              await onContinueRead(savedCallId);
            } catch (cause) {
              setContinueError(
                cause instanceof Error ? cause.message : interfaceCopy('发送失败，请重试。')
              );
            } finally {
              setContinuing(false);
            }
          }}
        >
          {interfaceCopy('基于已读内容继续')}
        </ActionButton>
      ) : null}
      {continueError ? (
        <StatusNotice as="p" tone="error" role="alert">
          {continueError}
        </StatusNotice>
      ) : null}
      {savedCallId ? (
        <Disclosure>
          <Disclosure.Summary>{interfaceCopy('问题详情')}</Disclosure.Summary>
          {copyButton}
        </Disclosure>
      ) : (
        copyButton
      )}
    </div>
  );
}

const messageTextOf = (item: SessionItemView): string | undefined =>
  payloadOf(item).origin === 'goal-continuation'
    ? interfaceCopy('目标自动续行')
    : (payloadOf(item).text ?? payloadOf(item).excerpt);

function CopyButton({ text, label }: { text: string; label: string }): JSX.Element {
  useInterfaceLanguage();
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (copied === 'idle') return;
    const timer = setTimeout(() => setCopied('idle'), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const name =
    copied === 'copied'
      ? interfaceCopy('已复制')
      : copied === 'failed'
        ? interfaceCopy('复制失败')
        : label;
  return (
    <MessageActionButton
      htmlType="button"
      aria-label={name}
      title={name}
      data-state={copied}
      onClick={async () => {
        try {
          if (!(await copyTextToClipboard(text))) throw new Error(interfaceCopy('复制失败'));
          setCopied('copied');
        } catch {
          setCopied('failed');
        }
      }}
    >
      {copied === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
    </MessageActionButton>
  );
}

function UserMessageItem({
  item,
  text,
  actions
}: {
  item?: SessionItemView;
  text?: string;
  actions?: ReactNode;
}): JSX.Element {
  useInterfaceLanguage();
  const payload = item ? payloadOf(item) : {};
  const author = discussionAuthor(item);
  const remote = useRemoteSession();
  const viewer = useContext(AuthContext)?.user;
  const authorId = author?.id ?? item?.requestedExecution?.actorId;
  if (payload.origin === 'goal-continuation')
    return (
      <p className="sess-notice-item" data-kind="goal-continuation">
        {payload.rejected ? interfaceCopy('目标续行未执行') : interfaceCopy('目标自动续行')}
      </p>
    );
  if (payload.origin === 'task-handoff')
    return (
      <p className="sess-notice-item" data-kind="task-handoff">
        {payload.rejected ? interfaceCopy('方案制定未执行') : interfaceCopy('按助手建议制定方案')}
      </p>
    );
  return (
    <SessionUserMessage
      itemId={item?.itemId}
      actions={actions}
      fromPeer={!!viewer && !!authorId && authorId !== viewer.id}
    >
      {authorId && (author || authorId !== viewer?.id) && (
        <span className="sess-goal-help" title={authorId}>
          {author?.name || (viewer?.id === authorId ? '你' : '成员 · ' + authorId.slice(-8))}
          {author?.relation && (
            <>
              {' '}
              ·{' '}
              <a
                href={
                  '?' +
                  new URLSearchParams({
                    ...Object.fromEntries(new URLSearchParams(window.location.search)),
                    highlightItem: 'input:' + author.relation.inputId
                  }).toString()
                }
              >
                {author.relation.kind === 'review'
                  ? '受托核对的原发言'
                  : author.relation.kind === 'correction'
                    ? '更正原发言'
                    : '回应原发言'}
              </a>
            </>
          )}
        </span>
      )}
      <SessionMessagePlugins value={payload.plugins} />
      <SessionMessageApplications value={payload.applications} />
      {Array.isArray(payload.attachmentVersionIds) && payload.attachmentVersionIds.length ? (
        <SessionAttachmentGroup
          ids={payload.attachmentVersionIds.filter((id) => typeof id === 'string')}
        />
      ) : null}
      <SessionUserBubble>
        {text ??
          (item ? messageTextOf(item) : undefined) ??
          interfaceCopy('输入 #{{v0}}', { v0: payload.inputSeq ?? '—' })}
      </SessionUserBubble>
      {!remote &&
        !hasMobileNativeCarrier() &&
        viewer?.kind === 'local-owner' &&
        author?.id === viewer.id &&
        author.inputId &&
        !author.relation &&
        item && (
          <DecisionMarker
            sessionId={item.sessionId}
            itemId={item.itemId}
            inputId={author.inputId}
          />
        )}
      {payload.rejected ? (
        <StatusNotice
          as="span"
          tone={
            payload.reason === 'discussion_reference_changed'
              ? 'info'
              : payload.reason === 'steer_not_supported'
                ? 'warning'
                : 'info'
          }
          className="sess-item-flag"
          role="note"
        >
          {payload.reason === 'discussion_reference_changed'
            ? '原发言或参与方已变化，请重新选择核对内容。'
            : payload.reason === 'steer_not_supported'
              ? interfaceCopy('当前执行流程无法在运行中接收补充。请将这条消息排入下一轮。')
              : interfaceCopy('该输入未被接纳')}
        </StatusNotice>
      ) : null}
      {payload.sourceRevisionChanged || payload.collaborationSourcesChanged ? (
        <StatusNotice as="span" tone="info" className="sess-item-flag" role="status">
          {payload.collaborationSourcesChanged
            ? interfaceCopy('协作资料已更新，受影响的步骤将自动重算。')
            : interfaceCopy('项目文件已更新，本轮将按最新版本继续。')}
          {payload.collaborationSourceRevisions?.map((change, index) => (
            <span key={index}>
              {' '}
              {change.kind === 'project-file'
                ? interfaceCopy('项目文件')
                : interfaceCopy('Office 文档')}{' '}
              v{change.from} → v{change.to}
            </span>
          ))}
        </StatusNotice>
      ) : null}
      {payload.retrying && !payload.rejected ? (
        <StatusNotice as="span" tone="warning" className="sess-item-flag" role="status">
          {interfaceCopy('服务暂时不可用，消息已保留，正在等待重试。')}
        </StatusNotice>
      ) : null}
    </SessionUserMessage>
  );
}

/**
 * One question and everything that answers it. While the question has
 * scrolled away and no user message is visible, a copy stays at the top of
 * the round: three lines at most, further lines covered by a fade.
 */
function TimelineRound({
  anchor,
  head,
  showPin,
  children
}: {
  anchor: string;
  head?: { item?: SessionItemView; text?: string; actions?: ReactNode; undo?: ReactNode };
  showPin: boolean;
  children: ReactNode;
}): JSX.Element {
  useInterfaceLanguage();
  const messageRef = useRef<HTMLDivElement>(null);
  const pinTextRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const text = head?.text ?? (head?.item ? messageTextOf(head.item) : undefined);
  useLayoutEffect(() => {
    const node = pinTextRef.current;
    if (!showPin || !node) {
      setOverflow(false);
      return;
    }
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [showPin, text]);
  return (
    <section className="sess-round" data-timeline-anchor={anchor}>
      {head && text ? (
        <div className="sess-round-pin">
          {showPin ? (
            <div className="sess-round-pin-frame">
              <div className="sess-round-pin-card" data-overflow={overflow || undefined}>
                <ConversationContentButton
                  kind="pinned-message"
                  className="sess-round-pin-bar"
                  title={interfaceCopy('回到这条消息')}
                  aria-label={interfaceCopy('回到这条消息：{{v0}}', { v0: text })}
                  onClick={() =>
                    messageRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                  }
                >
                  <span className="sess-round-pin-text" ref={pinTextRef}>
                    {text}
                  </span>
                </ConversationContentButton>
                {overflow ? <span className="sess-round-pin-mask" aria-hidden /> : null}
                {head.undo ? <div className="sess-round-pin-undo">{head.undo}</div> : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      {head ? (
        <div className="sess-round-question" ref={messageRef}>
          <UserMessageItem item={head.item} text={head.text} actions={head.actions} />
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** The boundary between inherited messages and this session's own conversation. */
function ForkOrigin({
  origin,
  onOpenSession
}: {
  origin: NonNullable<SessionView['forkOrigin']>;
  onOpenSession?: (sessionId: string) => void;
}): JSX.Element {
  useInterfaceLanguage();
  const source = origin.sourceSessionId;
  const name = origin.sourceTitle?.trim() || interfaceCopy('未命名会话');
  return (
    <div className="sess-fork-origin" role="separator" aria-label={interfaceCopy('分支来源')}>
      <span>
        {interfaceCopy('分支来自')}{' '}
        {source && onOpenSession ? (
          <ConversationContentButton
            kind="source-link"
            className="sess-fork-origin-source"
            onClick={() => onOpenSession(source)}
            title={name}
          >
            {name}
          </ConversationContentButton>
        ) : source ? (
          name
        ) : (
          interfaceCopy('一个你无法查看的会话')
        )}
      </span>
    </div>
  );
}

/** Animate only this bubble while the conversation and the reader's scroll position stay stable. */
const StreamingAgentMessage = memo(function StreamingAgentMessage({
  reasoningKey,
  text,
  epoch,
  summary,
  phase
}: {
  reasoningKey: string;
  text: string;
  epoch: string;
  summary: string;
  phase: ReturnType<typeof previewPhase>;
}) {
  const targets = useMemo(() => ({ message: { text, epoch } }), [text, epoch]);
  const fragment = useStreamReveal(targets).message?.text;
  return fragment || summary || phase === 'recovering' ? (
    <AgentMessageItem
      preview={fragment ?? ''}
      summaryPreview={summary}
      phase={phase}
      reasoningKey={reasoningKey}
    />
  ) : null;
});

function AgentMessageItem({
  item,
  deliveredFileIds,
  projectFileAction,
  text: savedText,
  memberReport = false,
  compactFailure = false,
  preview,
  summaryPreview,
  reasoningKey,
  pageLabel,
  phase,
  actions
}: {
  item?: SessionItemView;
  deliveredFileIds?: readonly string[] | undefined;
  projectFileAction?: ProjectFileAction | undefined;
  text?: string;
  compactFailure?: boolean;
  memberReport?: boolean;
  preview?: string;
  summaryPreview?: string;
  reasoningKey?: string;
  pageLabel?: string | undefined;
  phase?: ReturnType<typeof previewPhase>;
  actions?: ReactNode;
}): JSX.Element {
  useInterfaceLanguage();
  const payload = item ? payloadOf(item) : {};
  const text = savedText ?? preview ?? payload.text ?? payload.summary;
  const streaming =
    (preview !== undefined && phase === 'streaming') ||
    (!!payload.externalActivity && payload.status === 'running');
  // Each thinking block keeps its own reading choice; the surrounding turn's
  // disclosure never expands it.
  const [reasoningOpen, setReasoningOpen] = useSessionDisclosure(
    reasoningKey ?? JSON.stringify([item?.sessionId, 'reasoning', item?.itemId]),
    false
  );
  if (payload.origin === 'goal-continuation')
    return (
      <p className="sess-notice-item" data-kind="goal-continuation">
        {payload.rejected ? interfaceCopy('目标续行未执行') : interfaceCopy('目标自动续行')}
      </p>
    );
  if (payload.origin === 'task-handoff')
    return (
      <p className="sess-notice-item" data-kind="task-handoff">
        {payload.rejected ? interfaceCopy('方案制定未执行') : interfaceCopy('按助手建议制定方案')}
      </p>
    );
  // External adapters publish protocol-designated summaries. Old native
  // projections can still contain provider-private reasoning.
  const reasoning =
    summaryPreview ??
    payload.reasoningSummary ??
    (payload.externalActivity ? payload.reasoning : undefined);
  const previewNotice =
    phase === 'recovering'
      ? '实时预览不完整。'
      : phase === 'uncertain'
        ? '结果待核对，以上为未确认内容。'
        : phase === 'interrupted'
          ? '输出已中断，以上为未确认内容。'
          : phase === 'offline'
            ? '连接已断开，重新连接后核对内容。'
            : null;
  if (payload.externalActivity && !String(text ?? '').trim() && !String(reasoning ?? '').trim())
    return <></>;
  return (
    <div className="sess-message" data-role="agent" data-item-id={item ? item.itemId : undefined}>
      {reasoning && !compactFailure ? (
        <ReasoningRow
          text={reasoning.trim() === String(text ?? '').trim() ? '' : reasoning}
          title={interfaceCopy('思考')}
          running={false}
          settledPreview={transcriptPolicy.settledReasoningPreview}
          expanded={reasoningOpen}
          onToggle={() => setReasoningOpen(!reasoningOpen)}
        >
          <SessionMessageText text={reasoning} streaming={streaming} />
        </ReasoningRow>
      ) : null}
      <div className="sess-message-bubble">
        {text && pageLabel && payload.phase !== 'final_answer' ? (
          <Disclosure className="sess-reasoning">
            <Disclosure.Summary>{pageLabel}</Disclosure.Summary>
            <SessionMessageText text={text} />
          </Disclosure>
        ) : text ? (
          <SessionMessageText
            text={text}
            deliveredFileIds={deliveredFileIds}
            projectFileAction={projectFileAction}
            memberReport={memberReport}
            streaming={streaming}
            finalAnswer={payload.phase === 'final_answer'}
          />
        ) : reasoning || preview !== undefined ? null : payload.status === 'failed' ? (
          knownFailureText(payload)
        ) : payload.status === 'canceled' ? (
          interfaceCopy('已停止。')
        ) : null}
      </div>
      {payload.externalActivity && payload.status === 'unknown' ? (
        <span className="sess-item-flag" role="note">
          {interfaceCopy('结果待核对，以上为已保存的部分内容。')}
        </span>
      ) : null}
      {!compactFailure &&
      payload.externalActivity &&
      payload.interrupted &&
      payload.status !== 'unknown' ? (
        <span className="sess-item-flag" role="note">
          {payload.status === 'canceled'
            ? interfaceCopy('已停止，以上为部分内容。')
            : interfaceCopy('回复中断，以上为部分内容。')}
        </span>
      ) : null}
      {payload.truncated ? (
        <span className="sess-item-flag" role="note">
          {interfaceCopy('内容超出展示上限，记录不完整。')}
        </span>
      ) : null}
      {preview !== undefined && previewNotice ? (
        <span className="sess-item-flag" role="note">
          {interfaceCopy(previewNotice)}
        </span>
      ) : null}
      {payload.interrupted && !compactFailure ? (
        <span className="sess-item-flag" role="note">
          {payload.status === 'cancelled'
            ? interfaceCopy('已停止，以上为部分内容。')
            : interfaceCopy('回复中断，以上为部分内容。')}
        </span>
      ) : null}
      {actions}
    </div>
  );
}

function RouterAgentAnswerSource({
  answer,
  request,
  loadOlder
}: {
  answer: SessionItemView;
  request: SessionItemView | undefined;
  loadOlder?: (() => void) | undefined;
}) {
  const { search } = useLocation();
  return (
    <AgentAnswerSourceView
      answer={answer}
      request={request}
      loadOlder={loadOlder}
      search={search}
    />
  );
}

function AgentAnswerSource({
  answer,
  request,
  loadOlder
}: {
  answer: SessionItemView;
  request: SessionItemView | undefined;
  loadOlder?: (() => void) | undefined;
}) {
  const routed = useInRouterContext();
  if (!answer.contribution) return null;
  if (routed)
    return <RouterAgentAnswerSource answer={answer} request={request} loadOlder={loadOlder} />;
  return (
    <AgentAnswerSourceView
      answer={answer}
      request={request}
      loadOlder={loadOlder}
      search={window.location.search}
    />
  );
}

function AgentAnswerSourceView({
  answer,
  request,
  loadOlder,
  search
}: {
  answer: SessionItemView;
  request: SessionItemView | undefined;
  loadOlder?: (() => void) | undefined;
  search: string;
}) {
  const viewer = useContext(AuthContext)?.user;
  const remote = useRemoteSession();
  const source = answer.contribution;
  if (!source) return null;
  const params = new URLSearchParams(search);
  if (request) params.set('highlightItem', request.itemId);
  const actor = request?.requestedExecution?.actorId;
  const permalink = new URL(
    remote ? remoteSessionLink(remote) : '/session/' + encodeURIComponent(answer.sessionId),
    window.location.origin
  );
  permalink.searchParams.set('highlightItem', answer.itemId);
  return (
    <Disclosure className="sess-reasoning sess-answer-source" aria-label="答复来源">
      <Disclosure.Summary>查看答复来源</Disclosure.Summary>
      <dl>
        <dt>执行智能体</dt>
        <dd>
          {source.name} · <code>{source.agentId}</code>
        </dd>
        <dt>执行时的版本</dt>
        <dd>
          <code>{source.revisionId}</code>
        </dd>
        <dt>运行记录</dt>
        <dd>
          <code>{source.runId}</code>
        </dd>
        {request && actor && (
          <>
            <dt>发起请求的成员</dt>
            <dd>
              <span title={actor}>{actor === viewer?.id ? '你' : '成员 · ' + actor.slice(-8)}</span>{' '}
              · <a href={'?' + params.toString()}>查看原始请求</a>
            </dd>
          </>
        )}
      </dl>
      <CopyTextButton value={permalink.href}>复制答复链接</CopyTextButton>
      {!request &&
        (loadOlder ? (
          <ActionButton htmlType="button" onClick={loadOlder}>
            从更早的会话记录查找请求
          </ActionButton>
        ) : (
          <p>当前可见记录中没有关联的成员请求。</p>
        ))}
    </Disclosure>
  );
}

const PLAN_STATUS: Record<string, string> = {
  get completed() {
    return interfaceCopy('已完成');
  },
  get in_progress() {
    return interfaceCopy('进行中');
  }
};

/** `live`: the plan of the running turn, kept above its status line. */
function PlanItem({
  item,
  live,
  completedOnly = false
}: {
  item: SessionItemView;
  live?: boolean;
  completedOnly?: boolean;
}): JSX.Element {
  useInterfaceLanguage();
  const compact = useCompactViewport();
  const payload = payloadOf(item);
  const [expanded, setExpanded] = useState(false);
  if (payload.goalId)
    return (
      <section
        className="sess-plan"
        data-status={payload.status ?? 'active'}
        aria-label={interfaceCopy('目标')}
      >
        <div className="sess-plan-head">
          <Target size={15} aria-hidden />
          <strong>{interfaceCopy('目标')}</strong>
          <span className="sess-plan-progress">
            {payload.status === 'complete' && payload.completion?.kind === 'agent_reported'
              ? interfaceCopy('智能体报告完成')
              : payload.status === 'paused' && goalAttentionText(payload.attention)
                ? interfaceCopy('等待处理')
                : (goalStatusLabels[payload.status as keyof typeof goalStatusLabels] ??
                  interfaceCopy('状态待更新'))}
          </span>
        </div>
        {payload.status === 'complete' ? <GoalCompletion completion={payload.completion} /> : null}
        {payload.objective ? <p className="sess-plan-objective">{payload.objective}</p> : null}
        {payload.status === 'paused' && goalAttentionText(payload.attention) ? (
          <p className="sess-goal-attention">
            {goalAttentionText(payload.attention)}{' '}
            {interfaceCopy(
              compact
                ? ' 在“工具 → 更多工具 → 目标与续行”中重试。'
                : ' 在“打开工作区 → 更多工具 → 目标与续行”中重试。'
            )}
          </p>
        ) : null}
      </section>
    );
  const steps = payload.steps ?? [];
  const summary = planSummary(steps.map((step) => ({ content: step.text, status: step.status })));
  const visibleSteps = completedOnly ? steps.filter((step) => step.status === 'completed') : steps;
  const summaryText = completedOnly ? visibleSteps.at(-1)?.text : summary.activeContent;
  const objective = payload.text ?? payload.objective ?? payload.summary;
  return (
    <section
      className="sess-plan"
      data-status={payload.status ?? 'active'}
      data-live={live || undefined}
      aria-label={interfaceCopy('计划')}
    >
      <DisclosureRow
        className="sess-dsh"
        icon={<ListChecks size={15} aria-hidden />}
        title={interfaceCopy('计划')}
        ariaLabel={interfaceCopy('计划')}
        open={expanded}
        expandable
        expandOnRowClick
        keepContentWhenOpen
        onToggle={() => setExpanded(!expanded)}
        contentLayoutClassName="sess-dsh-tool-content"
        collapsedContent={
          <span className="sess-plan-summary">
            {steps.length > 0 && (
              <progress aria-hidden="true" max={steps.length} value={summary.done} />
            )}
            {steps.length > 0 && (
              <span>
                {summary.done}/{steps.length}
              </span>
            )}
            {!expanded && summaryText && (
              <span className="sess-plan-summary-text">
                {summaryText}
                {!completedOnly && summary.activeExtra ? ` +${summary.activeExtra}` : ''}
              </span>
            )}
          </span>
        }
      />
      {expanded && objective ? <p className="sess-plan-objective">{objective}</p> : null}
      {payload.externalActivity ? (
        <p className="sess-notice-item">
          {externalActivityName(payload)} {interfaceCopy(' 报告的步骤')}
          {payload.status === 'unknown'
            ? interfaceCopy(' · 当前进度待核对')
            : payload.status === 'canceled'
              ? interfaceCopy(' · 已停止')
              : payload.status === 'failed'
                ? interfaceCopy(' · 本轮未完成')
                : ''}
        </p>
      ) : null}
      {expanded && visibleSteps.length ? (
        <ol className="sess-plan-steps">
          {visibleSteps.map((step, index) => (
            <li key={index} data-status={step.status}>
              <span className="sess-plan-mark" aria-hidden>
                {step.status === 'completed' ? (
                  <Check size={11} strokeWidth={2.5} />
                ) : step.status === 'in_progress' && live ? (
                  <Loader2 size={11} strokeWidth={2.5} className="sess-spinner" />
                ) : null}
              </span>
              <span className="sess-sr-only">
                {PLAN_STATUS[step.status] ?? interfaceCopy('待处理')}
              </span>
              <span className="sess-plan-text">{step.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** One ordered process per turn, followed by its final answer. */
function AgentTurn({
  turn,
  renderEntry,
  state,
  items,
  actions,
  profile,
  toolPreviews,
  projectId,
  onOpenArtifact,
  background = false,
  compact = false,
  hoistLivePlan = false,
  showInlineProgress = true
}: {
  compact?: boolean;
  background?: boolean;
  hoistLivePlan?: boolean;
  showInlineProgress?: boolean;
  profile?: { name: string; avatarUrl?: string };
  toolPreviews?: ReadonlySet<string>;
  turn: TurnEntry;
  renderEntry: (entry: TimelineEntry, projectFileAction?: ProjectFileAction) => JSX.Element | null;
  projectId?: string | null | undefined;
  onOpenArtifact?: OpenSessionArtifact | undefined;
  state: SessionViewState;
  items: readonly SessionItemView[];
  actions?: ReactNode;
}): JSX.Element {
  useInterfaceLanguage();
  const incomplete = turn.incomplete;
  const fileAction = useTurnProjectFiles(projectId, turn.projectFiles);
  const artifacts = turn.files.flatMap((entry) =>
    entry.kind === 'item' && entry.item.kind === 'artifact_version' ? [entry.item] : []
  );
  const fileCount = artifacts.length + (fileAction ? (turn.projectFiles?.length ?? 0) : 0);
  const fileList = fileCount > 5;
  const renderStep = (entry: TimelineEntry) =>
    entry.kind === 'item' && entry.item.kind === 'plan' ? (
      // Only the running checklist moves to the status row; a settled one stays as the record.
      hoistLivePlan && entry === turn.plan ? null : (
        <PlanItem
          key={entry.item.itemId}
          item={entry.item}
          live={entry === turn.plan}
          completedOnly={!!incomplete}
        />
      )
    ) : (
      renderEntry(entry, entry === turn.answer ? fileAction : undefined)
    );
  const liveStatus = turn.running && (
    <TurnLiveStatus
      compact
      showProgress={showInlineProgress}
      live={turn.live ?? { kind: 'thinking' }}
      startedAt={turn.runStartedAt ?? turn.startedAt}
      runIds={turn.runIds}
      state={state}
      items={items}
    />
  );
  const activeToolId =
    turn.live?.kind === 'draft'
      ? turn.live.itemId
      : turn.live?.kind === 'call'
        ? turn.live.item.itemId
        : undefined;
  const groupActivity =
    liveStatus && activeToolId && (!compact || turn.process?.attention)
      ? {
          itemId: activeToolId,
          indicator: showInlineProgress && (
            <>
              <span className="sess-live-dot" aria-hidden />
              <LiveElapsed startedAt={turn.runStartedAt ?? turn.startedAt} />
            </>
          ),
          fallback: liveStatus
        }
      : undefined;
  return (
    <article
      className="sess-turn"
      aria-label={interfaceCopy('{{v0}} 的回复', { v0: profile?.name || 'KeeCo' })}
      data-running={turn.running || undefined}
    >
      {incomplete ? (
        <ConversationProcessFlow
          sessionId={state.session?.id}
          entries={incomplete.steps}
          settled
          open
          urgent={(entry) => entry.kind === 'item' && entry.item.kind !== 'call'}
          parallelGroup={() => undefined}
          renderEntry={renderStep}
        />
      ) : compact && !turn.process?.attention ? (
        <>
          <QuestionResultSequence
            entries={turn.process?.entries ?? turn.inline}
            renderEntry={(entry) => {
              if (entry.kind !== 'item') return [];
              if (entry.memberArrival || entry.item.kind === 'question') return renderEntry(entry);
              return callFamily([entry.item], items)
                .filter((item) => item.kind === 'call' && approvalResultStatus(item.payload))
                .map((item) => <ApprovalResult key={item.itemId} item={item} items={items} />);
            }}
          />
          {turn.answer ? renderStep(turn.answer) : null}
        </>
      ) : (
        <ProcessDisclosure
          process={turn.process}
          inline={turn.inline}
          answer={turn.answer}
          items={items}
          renderEntry={renderStep}
          toolPreviews={
            toolPreviews ??
            new Set(
              Object.entries(state.previews)
                .filter(([, preview]) => preview.tool)
                .map(([id]) => id)
            )
          }
          background={background}
          groupActivity={groupActivity}
        />
      )}
      {turn.surfaces.map((entry) => renderEntry(entry))}
      {fileCount > 0 ? (
        <ul
          className="sess-turn-files"
          role="list"
          aria-label={interfaceCopy('文件')}
          data-list={fileList || undefined}
        >
          {artifacts.map((item) => (
            <li key={item.itemId}>
              <ArtifactCard item={item} onOpen={onOpenArtifact} list={fileList} />
            </li>
          ))}
          {fileAction && turn.projectFiles ? (
            <TurnProjectFiles files={turn.projectFiles} fileAction={fileAction} list={fileList} />
          ) : null}
        </ul>
      ) : null}
      {turn.files.map((entry) =>
        entry.kind === 'item' && entry.item.kind === 'artifact_version' ? null : renderEntry(entry)
      )}
      {incomplete || turn.live?.kind === 'model-retry' ? (
        <div className="sess-turn-model-status">
          {incomplete ? <ModelFailureNotice item={incomplete.notice} /> : liveStatus}
        </div>
      ) : (
        !groupActivity && liveStatus
      )}
      {turn.notices.map((entry) => renderEntry(entry))}
      {!incomplete && actions}
    </article>
  );
}

const EMPTY_BACKGROUND_RUN_IDS: readonly string[] = [];
const EMPTY_CONNECTION_REQUESTS: readonly ConnectionInteractionView[] = [];
const EMPTY_INHERITED_MESSAGES: NonNullable<SessionForkOriginView['messages']> = [];
const EMPTY_SUPPLEMENTAL_ENTRIES: readonly SessionTimelineEntry[] = [];
const readingAnchorAttributes = ['data-process-item-id', 'data-item-id', 'data-chat-anchor-key'];
const readingAnchorSelector = readingAnchorAttributes
  .map((attribute) => `[${attribute}]`)
  .join(', ');
const EMPTY_MEMBER_ROWS: ReadonlyMap<string, ReturnType<typeof memberActivityRows>[number]> =
  new Map();
const EMPTY_TOOL_PREVIEWS: ReadonlySet<string> = new Set();

interface PreviewTargetFacts {
  hasAny: boolean;
  ids: Set<string>;
  anchors: Set<string>;
  runIds: Set<string>;
  hasUnscopedTool: boolean;
}

function collectPreviewTargetFacts(previews: SessionViewState['previews']): PreviewTargetFacts {
  const ids = new Set<string>();
  const anchors = new Set<string>();
  const runIds = new Set<string>();
  let hasUnscopedTool = false;
  for (const [id, preview] of Object.entries(previews)) {
    if (preview.modelRetry !== undefined) continue;
    ids.add(id);
    if (preview.anchorItemId) anchors.add(preview.anchorItemId);
    if (preview.runId) runIds.add(preview.runId);
    if (preview.tool && !preview.runId && !preview.anchorItemId) hasUnscopedTool = true;
  }
  return { hasAny: ids.size > 0, ids, anchors, runIds, hasUnscopedTool };
}

function entryTouchesPreview(entry: PresentationEntry, facts: PreviewTargetFacts): boolean {
  if (entry.kind === 'preview') return true;
  if (entry.kind === 'item') {
    if (!facts.hasAny) return false;
    const itemId = entry.item.itemId;
    if (facts.ids.has(itemId) || facts.anchors.has(itemId)) return true;
    const runId = payloadOf(entry.item).runId;
    return typeof runId === 'string' && facts.runIds.has(runId);
  }
  if (entry.running) return true;
  if (!facts.hasAny) return false;
  if (facts.hasUnscopedTool && !entry.process?.settled) return true;
  if (entry.runIds?.some((id) => facts.runIds.has(id))) return true;
  if (entry.answer && entryTouchesPreview(entry.answer, facts)) return true;
  return (
    entry.inline.some((item) => entryTouchesPreview(item, facts)) ||
    (entry.process?.entries.some((item) => entryTouchesPreview(item, facts)) ?? false) ||
    entry.surfaces.some((item) => entryTouchesPreview(item, facts)) ||
    entry.files.some((item) => entryTouchesPreview(item, facts)) ||
    entry.notices.some((item) => entryTouchesPreview(item, facts))
  );
}

interface TimelineRoundData {
  key: string;
  head?: SessionItemView;
  entries: PresentationEntry[];
}

function roundIsLive(
  round: TimelineRoundData,
  awaitingTurn: TurnEntry | undefined,
  isLastRound: boolean,
  facts: PreviewTargetFacts
): boolean {
  if (isLastRound && awaitingTurn) return true;
  if (facts.hasAny && round.head && facts.anchors.has(round.head.itemId)) return true;
  return round.entries.some((entry) => entryTouchesPreview(entry, facts));
}

function renderBranchButton(params: {
  from: BranchFrom;
  label: string;
  hint: string;
  branching?: string | undefined;
  restoring?: number | undefined;
  onBranch?: ((from: BranchFrom) => void) | undefined;
}): JSX.Element {
  const { from, label, hint, branching, restoring, onBranch } = params;
  const busy = branching === `${from.placement}:${from.inputSeq}`;
  return (
    <MessageActionButton
      htmlType="button"
      aria-label={busy ? interfaceCopy('{{v0}}中', { v0: label }) : label}
      title={hint}
      disabled={!!branching || restoring !== undefined}
      aria-busy={busy || undefined}
      onClick={() => onBranch?.(from)}
    >
      {busy ? (
        <Loader2 size={14} className="sess-spinner" aria-hidden />
      ) : from.placement === 'after' ? (
        <Split size={15} style={{ transform: 'rotate(90deg)' }} aria-hidden />
      ) : (
        <Undo2 size={14} aria-hidden />
      )}
    </MessageActionButton>
  );
}

function renderRestoreButton(params: {
  item: SessionItemView;
  onRestore?: ((inputSeq: number) => void) | undefined;
  draft: boolean;
  restoring?: number | undefined;
  restoreDisabled?: boolean | undefined;
  branching?: string | undefined;
}): ReactNode {
  const { item, onRestore, draft, restoring, restoreDisabled, branching } = params;
  const payload = payloadOf(item);
  const text = messageTextOf(item);
  const inputSeq = payload.inputSeq;
  if (!text || payload.rejected || !onRestore || draft || typeof inputSeq !== 'number') return null;
  const busy = restoring === inputSeq;
  return (
    <MessageActionButton
      htmlType="button"
      aria-label={busy ? interfaceCopy('正在回到检查点') : interfaceCopy('回到此检查点')}
      title={
        restoreDisabled
          ? interfaceCopy('请先停止当前任务并处理排队输入')
          : interfaceCopy('回到这条消息发送前，恢复对话和输入')
      }
      disabled={restoreDisabled || !!branching || restoring !== undefined}
      aria-busy={busy || undefined}
      onClick={() => onRestore(inputSeq)}
    >
      {busy ? (
        <Loader2 size={14} className="sess-spinner" aria-hidden />
      ) : (
        <Undo2 size={14} aria-hidden />
      )}
    </MessageActionButton>
  );
}

function renderUserActions(params: {
  item: SessionItemView;
  presentation: 'full' | 'assistant' | 'member';
  onRestore?: ((inputSeq: number) => void) | undefined;
  draft: boolean;
  restoring?: number | undefined;
  restoreDisabled?: boolean | undefined;
  branching?: string | undefined;
}): ReactNode {
  const { item, presentation, onRestore, draft, restoring, restoreDisabled, branching } = params;
  if (presentation === 'assistant') return null;
  const payload = payloadOf(item);
  const text = messageTextOf(item);
  if (
    !text ||
    payload.rejected ||
    payload.origin === 'goal-continuation' ||
    payload.origin === 'task-handoff'
  )
    return null;
  return (
    <div className="sess-message-actions" role="group" aria-label={interfaceCopy('消息操作')}>
      <CopyButton text={text} label={interfaceCopy('复制消息')} />
      {renderRestoreButton({ item, onRestore, draft, restoring, restoreDisabled, branching })}
    </div>
  );
}

function renderTurnActions(params: {
  turn: TurnEntry;
  presentation: 'full' | 'assistant' | 'member';
  items: readonly SessionItemView[];
  state: SessionViewState;
  onBranch?: ((from: BranchFrom) => void) | undefined;
  draft: boolean;
  remoteSession: ReturnType<typeof useRemoteSession>;
  branching?: string | undefined;
  restoring?: number | undefined;
}): ReactNode {
  const { turn, presentation, items, state, onBranch, draft, remoteSession, branching, restoring } =
    params;
  if (presentation === 'assistant') return null;
  const reply = turn.answer?.kind === 'item' ? turn.answer.item : undefined;
  const answer = reply && payloadOf(reply);
  // A partial page can display the settlement until the reply is loaded.
  const feedbackItemId =
    (reply?.process?.kind === 'run' && reply.process.resultItemId) || reply?.itemId;
  const text = answer?.text ?? answer?.summary;
  const { modelName, inputTokens, outputTokens } = turnRuntimeInfo(items, turn.usageRunIds ?? []);
  const hasUsage = inputTokens !== undefined || outputTokens !== undefined;
  const usage = hasUsage ? (
    <TurnTokenUsage inputTokens={inputTokens} outputTokens={outputTokens} />
  ) : null;
  if (turn.running) return usage;
  if (!text && !modelName && !hasUsage) return null;
  const canBranch = !!text && !!onBranch && !draft && turn.inputSeq !== undefined;
  return (
    <div
      className="sess-turn-actions"
      role="group"
      aria-label={interfaceCopy('回复操作')}
      tabIndex={text ? undefined : 0}
    >
      {text ? <CopyButton text={text} label={interfaceCopy('复制回复')} /> : null}
      {presentation !== 'member' && !remoteSession && text && !draft && reply && feedbackItemId ? (
        <ReplyFeedback
          key={`${reply.sessionId}:${feedbackItemId}`}
          sessionId={reply.sessionId}
          itemId={feedbackItemId}
          completedRunId={completedReplyRun(state, reply)}
        />
      ) : null}
      {canBranch
        ? renderBranchButton({
            from: { inputSeq: turn.throughInputSeq ?? turn.inputSeq!, placement: 'after' },
            label: interfaceCopy('从这里分支'),
            hint: interfaceCopy('新建会话，带上到这条回复为止的对话继续'),
            branching,
            restoring,
            onBranch
          })
        : null}
      {modelName ? (
        <span className="sess-turn-usage" aria-label={interfaceCopy('所用模型')}>
          <span className="sess-live-model">{modelName}</span>
        </span>
      ) : null}
      {usage}
    </div>
  );
}

interface SessionRoundRowProps {
  round: TimelineRoundData;
  sessionKey: string;
  showPin: boolean;
  awaitingTurn: TurnEntry | undefined;
  isLive: boolean;
  state: SessionViewState;
  items: readonly SessionItemView[];
  receivedPreviews: Record<string, string>;
  toolPreviews: ReadonlySet<string>;
  conversationById: ReadonlyMap<
    string,
    ReturnType<typeof assembleSessionConversation>['nodes'][number]
  >;
  pluginsByItemId: ReadonlyMap<string, ReturnType<typeof sessionPluginRows>[number]>;
  failureCards: {
    retained: ReadonlySet<string>;
    runs: ReadonlySet<string>;
    taskReports: ReadonlyMap<string, 'delivered' | 'missing'>;
  };
  memberRequests: ReadonlyMap<string, SessionItemView>;
  deliveredFilesByRun: ReadonlyMap<string, string[]>;
  savedPages: ReadonlyMap<string, string>;
  parallel: ReadonlySet<string>;
  memberRowsByKey: ReadonlyMap<string, ReturnType<typeof memberActivityRows>[number]>;
  collaborationMembers?: readonly SessionAgentMember[] | undefined;
  collaborationOnOpen?: ((key: string, name: string) => void) | undefined;
  connectionRequests: readonly ConnectionInteractionView[];
  backgroundRunIds: readonly string[];
  processDefinitions?: readonly ConversationDefinition[] | undefined;
  presentation: 'full' | 'assistant' | 'member';
  hoistLivePlan: boolean;
  runningTurnKey?: string | undefined;
  agentProfile?: { name: string; avatarUrl?: string } | undefined;
  callExtensions?: boolean | undefined;
  openBrowserResource?: ((resourceId: string) => Promise<void>) | undefined;
  remoteSession: ReturnType<typeof useRemoteSession>;
  draft: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  interfaceLanguage: string;
  branching?: string | undefined;
  restoring?: number | undefined;
  restoreDisabled?: boolean | undefined;
  renderInteraction?: ((itemId: string) => ReactNode) | undefined;
  onLoadOlder?: (() => Promise<void>) | undefined;
  onSurfaceApplied: () => void;
  onOpenArtifact?:
    ((resourceId: string, versionRef: string, mode?: 'snapshot') => void) | undefined;
  onBranch?: ((from: BranchFrom) => void) | undefined;
  onContinueRead?: ((callId: string) => Promise<void>) | undefined;
  onRestore?: ((inputSeq: number) => void) | undefined;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameProcessDefinitions(
  a: readonly ConversationDefinition[] | undefined,
  b: readonly ConversationDefinition[] | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.kind !== b[i]!.kind || a[i]!.present !== b[i]!.present) return false;
  }
  return true;
}

function sameConnectionRequests(
  a: readonly ConnectionInteractionView[],
  b: readonly ConnectionInteractionView[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left !== right &&
      (left.id !== right.id ||
        left.runId !== right.runId ||
        left.callId !== right.callId ||
        left.status !== right.status ||
        left.ready !== right.ready ||
        left.revision !== right.revision ||
        left.expiresAt !== right.expiresAt ||
        left.requestDigest !== right.requestDigest)
    )
      return false;
  }
  return true;
}

function sameTimelineEntry(a: TimelineEntry, b: TimelineEntry): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'preview' && b.kind === 'preview')
    return a.itemId === b.itemId && a.runId === b.runId;
  if (a.kind === 'item' && b.kind === 'item') {
    if (a.retainedStep !== b.retainedStep || a.memberArrival !== b.memberArrival) return false;
    if (a.item === b.item) return true;
    // withMemberArrivals builds a fresh synthetic notice item on each pass.
    if (a.memberArrival)
      return (
        a.item.itemId === b.item.itemId &&
        a.item.revision === b.item.revision &&
        a.item.kind === b.item.kind &&
        record(a.item.payload)?.timelineAt === record(b.item.payload)?.timelineAt
      );
    return false;
  }
  return false;
}

function sameTimelineEntryArray(a: readonly TimelineEntry[], b: readonly TimelineEntry[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameTimelineEntry(a[i]!, b[i]!)) return false;
  return true;
}

function sameProjectFiles(a: TurnEntry['projectFiles'], b: TurnEntry['projectFiles']): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((file, index) => {
    const other = b[index]!;
    return (
      file.path === other.path && file.version === other.version && file.digest === other.digest
    );
  });
}

function samePresentationEntry(a: PresentationEntry, b: PresentationEntry): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind !== 'turn') return b.kind !== 'turn' && sameTimelineEntry(a, b);
  if (b.kind !== 'turn') return false;
  return (
    a.key === b.key &&
    a.background === b.background &&
    a.foregroundContinuation === b.foregroundContinuation &&
    a.running === b.running &&
    a.startedAt === b.startedAt &&
    a.runStartedAt === b.runStartedAt &&
    a.inputSeq === b.inputSeq &&
    a.throughInputSeq === b.throughInputSeq &&
    sameStringArray(a.runIds ?? [], b.runIds ?? []) &&
    sameStringArray(a.usageRunIds ?? [], b.usageRunIds ?? []) &&
    (a.answer === b.answer ||
      (!!a.answer && !!b.answer && sameTimelineEntry(a.answer, b.answer))) &&
    (a.plan === b.plan || (!!a.plan && !!b.plan && sameTimelineEntry(a.plan, b.plan))) &&
    sameTimelineEntryArray(a.inline, b.inline) &&
    sameTimelineEntryArray(a.surfaces, b.surfaces) &&
    sameTimelineEntryArray(a.files, b.files) &&
    sameProjectFiles(a.projectFiles, b.projectFiles) &&
    sameTimelineEntryArray(a.notices, b.notices) &&
    a.incomplete === b.incomplete &&
    a.process?.key === b.process?.key &&
    a.process?.settled === b.process?.settled &&
    a.process?.running === b.process?.running &&
    a.process?.attention === b.process?.attention &&
    a.process?.outcome === b.process?.outcome &&
    a.process?.observation === b.process?.observation &&
    a.process?.duration === b.process?.duration &&
    a.process?.currentRunId === b.process?.currentRunId &&
    sameTimelineEntryArray(a.process?.entries ?? [], b.process?.entries ?? [])
  );
}

function sameTimelineRound(a: TimelineRoundData, b: TimelineRoundData): boolean {
  if (a === b) return true;
  if (a.key !== b.key || a.head !== b.head || a.entries.length !== b.entries.length) return false;
  for (let i = 0; i < a.entries.length; i++)
    if (!samePresentationEntry(a.entries[i]!, b.entries[i]!)) return false;
  return true;
}

const EMPTY_RECEIVED_PREVIEWS: Record<string, string> = {};

function areSessionRoundPropsEqual(
  prev: SessionRoundRowProps,
  next: SessionRoundRowProps
): boolean {
  if (prev.isLive || next.isLive) return false;
  return (
    sameTimelineRound(prev.round, next.round) &&
    prev.sessionKey === next.sessionKey &&
    prev.showPin === next.showPin &&
    prev.awaitingTurn === next.awaitingTurn &&
    prev.items === next.items &&
    prev.state.inputs === next.state.inputs &&
    prev.state.liveRun === next.state.liveRun &&
    prev.state.conversationEvents === next.state.conversationEvents &&
    prev.state.session === next.state.session &&
    prev.state.policyRevision === next.state.policyRevision &&
    prev.state.status === next.state.status &&
    prev.state.connection === next.state.connection &&
    sameConnectionRequests(prev.connectionRequests, next.connectionRequests) &&
    prev.collaborationMembers === next.collaborationMembers &&
    prev.collaborationOnOpen === next.collaborationOnOpen &&
    sameStringArray(prev.backgroundRunIds, next.backgroundRunIds) &&
    prev.memberRowsByKey === next.memberRowsByKey &&
    sameProcessDefinitions(prev.processDefinitions, next.processDefinitions) &&
    prev.branching === next.branching &&
    prev.restoring === next.restoring &&
    prev.restoreDisabled === next.restoreDisabled &&
    prev.presentation === next.presentation &&
    prev.hoistLivePlan === next.hoistLivePlan &&
    prev.runningTurnKey === next.runningTurnKey &&
    prev.agentProfile?.name === next.agentProfile?.name &&
    prev.agentProfile?.avatarUrl === next.agentProfile?.avatarUrl &&
    prev.callExtensions === next.callExtensions &&
    prev.openBrowserResource === next.openBrowserResource &&
    prev.remoteSession === next.remoteSession &&
    prev.draft === next.draft &&
    prev.hasOlder === next.hasOlder &&
    prev.loadingOlder === next.loadingOlder &&
    prev.interfaceLanguage === next.interfaceLanguage &&
    prev.renderInteraction === next.renderInteraction &&
    prev.onSurfaceApplied === next.onSurfaceApplied &&
    prev.onOpenArtifact === next.onOpenArtifact &&
    prev.onBranch === next.onBranch &&
    prev.onContinueRead === next.onContinueRead &&
    prev.onRestore === next.onRestore &&
    prev.onLoadOlder === next.onLoadOlder
  );
}

const SessionRoundRow = memo(function SessionRoundRow(props: SessionRoundRowProps): JSX.Element {
  const {
    round,
    showPin,
    awaitingTurn,
    state,
    items,
    receivedPreviews,
    toolPreviews,
    conversationById,
    pluginsByItemId,
    failureCards,
    memberRequests,
    deliveredFilesByRun,
    savedPages,
    parallel,
    memberRowsByKey,
    collaborationMembers,
    collaborationOnOpen,
    backgroundRunIds,
    presentation,
    hoistLivePlan,
    runningTurnKey,
    agentProfile,
    callExtensions,
    openBrowserResource,
    remoteSession,
    draft,
    hasOlder,
    loadingOlder,
    branching,
    restoring,
    restoreDisabled,
    renderInteraction,
    onLoadOlder,
    onSurfaceApplied,
    onOpenArtifact,
    onBranch,
    onContinueRead,
    onRestore
  } = props;

  const renderEntry = (
    entry: PresentationEntry,
    projectFileAction?: ProjectFileAction
  ): JSX.Element | null => {
    if (entry.kind === 'item') {
      if (entry.memberArrival && collaborationMembers && collaborationOnOpen) {
        const row = memberRowsByKey.get(entry.memberArrival);
        return row ? (
          <MemberJoinCard key={entry.item.itemId} row={row} onOpen={collaborationOnOpen} />
        ) : null;
      }
      const node = conversationById.get(entry.item.itemId);
      const plugin = pluginsByItemId.get(entry.item.itemId);
      if (plugin) return <PluginProcessRow key={plugin.itemId} row={plugin} />;
      if (
        node &&
        (record(entry.item.payload)?.lastEventType === 'process.updated' ||
          ['skill', 'unavailable'].includes(node.process.kind))
      )
        return <ProcessNodeContent key={node.key} node={node} />;
    }
    if (entry.kind === 'turn')
      return (
        <AgentTurn
          key={entry.key}
          compact={presentation === 'assistant'}
          hoistLivePlan={hoistLivePlan}
          showInlineProgress={entry.key !== runningTurnKey}
          background={
            entry.background ||
            (!entry.foregroundContinuation &&
              backgroundRunIds.some((runId) => entry.runIds?.includes(runId)))
          }
          profile={turnAgentProfile(entry, items) ?? agentProfile}
          turn={entry}
          renderEntry={renderEntry}
          projectId={
            !remoteSession && !draft && state.connection !== 'revoked'
              ? state.session?.projectId
              : undefined
          }
          onOpenArtifact={onOpenArtifact}
          state={state}
          items={items}
          toolPreviews={toolPreviews}
          actions={renderTurnActions({
            turn: entry,
            presentation,
            items,
            state,
            onBranch,
            draft,
            remoteSession,
            branching,
            restoring
          })}
        />
      );
    if (entry.kind === 'preview' && state.previews[entry.itemId]?.tool)
      return <ToolDraftCard key={entry.itemId} state={state} itemId={entry.itemId} items={items} />;
    if (entry.kind === 'preview') {
      const preview = state.previews[entry.itemId];
      return preview ? (
        <StreamingAgentMessage
          key={entry.itemId}
          reasoningKey={JSON.stringify([state.session?.id, 'reasoning', entry.itemId])}
          epoch={preview.streamEpoch}
          text={receivedPreviews[`${entry.itemId}:text`] ?? ''}
          summary={receivedPreviews[`${entry.itemId}:reasoning_summary`] ?? ''}
          phase={previewPhase(state, entry.itemId)}
        />
      ) : null;
    }
    const item = entry.item;
    const payload = payloadOf(item);
    if (payload.lastEventType === 'model.routing.applied') {
      // A saved routing decision remains readable after the runtime is stopped.
      const route = sessionModelRouteSchema.safeParse(record(item.payload)?.modelRoute);
      return route.success ? (
        <ModelRoutingDecisionRow key={item.itemId} route={route.data} />
      ) : null;
    }
    const taskReport = failureCards.taskReports.get(item.itemId);
    if (taskReport) {
      const message = payload.failure?.message?.trim();
      return taskReport === 'missing' && message ? (
        <div className="sess-message-bubble" key={item.itemId}>
          <SessionMessageText text={message} />
        </div>
      ) : null;
    }
    if (failureCards.retained.has(item.itemId))
      return <ModelFailureNotice key={item.itemId} item={item} />;
    if (
      payload.lastEventType === 'run.settled' &&
      ['failed', 'canceled', 'cancelled'].includes(payload.status ?? '')
    ) {
      if (payload.status === 'failed')
        return (
          <FailureMessage
            key={item.itemId}
            item={item}
            items={items}
            onContinueRead={onContinueRead}
          />
        );
      return (
        <StatusNotice
          as="div"
          tone="info"
          key={item.itemId}
          className="sess-message-bubble"
          role="status"
        >
          <SessionMessageText text={interfaceCopy('已停止。')} />
        </StatusNotice>
      );
    }
    if (state.session?.forkOrigin && payloadOf(item).lastEventType === 'fork.created') return null;
    switch (item.kind) {
      case 'user_message':
        return (
          <UserMessageItem
            key={item.itemId}
            item={item}
            actions={renderUserActions({
              item,
              presentation,
              onRestore,
              draft,
              restoring,
              restoreDisabled,
              branching
            })}
          />
        );
      case 'agent_message': {
        const payload = payloadOf(item);
        if (
          payload.lastEventType === 'plugin.delivery' ||
          payload.lastEventType === 'application.delivery'
        ) {
          const media =
            payload.lastEventType === 'plugin.delivery'
              ? payload.pluginDelivery
              : payload.applicationDelivery;
          return (
            <PluginDeliveryMessage
              key={item.itemId}
              title={payload.title ?? interfaceCopy('插件结果')}
              text={payload.text ?? ''}
              {...(media ? { media } : {})}
              {...(payload.lastEventType === 'plugin.delivery' && payload.document !== undefined
                ? { document: payload.document }
                : {})}
            />
          );
        }
        return (
          <Fragment key={item.itemId}>
            <AgentMessageItem
              item={item}
              projectFileAction={projectFileAction}
              memberReport={presentation === 'member'}
              compactFailure={
                entry.retainedStep || (!!payload.runId && failureCards.runs.has(payload.runId))
              }
              deliveredFileIds={payload.runId ? deliveredFilesByRun.get(payload.runId) : undefined}
              pageLabel={savedPages.get(
                JSON.stringify([payload.runId, record(item.payload)?.callId])
              )}
            />
            {item.contribution && (
              <AgentAnswerSource
                answer={item}
                request={memberRequests.get(item.contribution.runId)}
                loadOlder={hasOlder && !loadingOlder ? onLoadOlder : undefined}
              />
            )}
          </Fragment>
        );
      }
      case 'call':
        return (
          <Fragment key={item.itemId}>
            <RunTree
              renderInteraction={renderInteraction}
              callExtensions={callExtensions && presentation !== 'assistant'}
              openBrowserResource={openBrowserResource}
              executionRelation
              key={item.itemId}
              item={item}
              projectId={
                !remoteSession && !draft && state.connection !== 'revoked'
                  ? state.session?.projectId
                  : undefined
              }
              children={entry.retainedStep ? [] : directCallChildren(item.itemId, items)}
              descendants={items}
              parallel={parallel}
              onOpenArtifact={onOpenArtifact}
            />
          </Fragment>
        );
      case 'question': {
        const payload = payloadOf(item);
        const answered = payload.status === 'resolved' || payload.status === 'answered';
        const stopped =
          payload.blocking === 'run' &&
          payload.stopEpoch !== undefined &&
          state.session &&
          payload.stopEpoch < state.session.stopEpoch;
        // DSH question takeover owns the composer seat; the transcript receives
        // only the durable answer. Approval interactions stay at their call.
        if (!answered && !stopped)
          return <Fragment key={item.itemId}>{renderInteraction?.(item.itemId)}</Fragment>;
        return (
          <HostQuestionReply
            itemId={item.itemId}
            key={item.itemId}
            question={payload.question ?? interfaceCopy('需要你的回应')}
            answer={typeof payload.answer === 'string' ? payload.answer : undefined}
            answered={answered}
          />
        );
      }
      case 'surface': {
        const payload = payloadOf(item);
        if (payload.surface && !remoteSession) {
          return (
            <SurfaceRenderer
              key={item.itemId}
              surface={payload.surface}
              onApplied={onSurfaceApplied}
            />
          );
        }
        return (
          <section
            key={item.itemId}
            className="sess-activity"
            data-status="ended"
            aria-label={interfaceCopy('动态界面')}
          >
            <div className="sess-activity-head">
              <span className="sess-activity-summary">
                {interfaceCopy('交互内容已更新，请打开最新界面查看。')}
              </span>
            </div>
          </section>
        );
      }
      case 'artifact_version': {
        return <ArtifactCard key={item.itemId} item={item} onOpen={onOpenArtifact} />;
      }
      case 'delivery': {
        const payload = payloadOf(item);
        const statusLabel =
          payload.status === 'completed'
            ? interfaceCopy('已完成')
            : payload.status === 'partial'
              ? interfaceCopy('部分完成')
              : payload.status === 'failed'
                ? interfaceCopy('发送失败')
                : payload.status === 'executing'
                  ? interfaceCopy('发送中')
                  : payload.status === 'approved'
                    ? interfaceCopy('已确认，待发送')
                    : interfaceCopy('待确认');
        const receiptsByTarget = new Map(
          (payload.receipts ?? []).map((receipt) => [receipt.targetId, receipt.outcome])
        );
        return (
          <section
            key={item.itemId}
            className="sess-activity"
            data-status={
              payload.status === 'completed'
                ? 'ended'
                : payload.status === 'failed'
                  ? 'error'
                  : 'waiting'
            }
            aria-label={interfaceCopy('交付')}
          >
            <div className="sess-activity-head">
              <span className="sess-activity-summary">
                {interfaceCopy('交付 · ')}
                {statusLabel}
              </span>
            </div>
            {(payload.items ?? []).length ? (
              <ul className="sess-delivery-items">
                {(payload.items ?? []).map((entry) => (
                  <li key={`${entry.resourceId}@${entry.versionRef}`}>
                    <SessionResourceName
                      sessionId={item.sessionId}
                      resourceId={entry.resourceId}
                      versionRef={entry.versionRef}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            {(payload.targets ?? []).length ? (
              <ul className="sess-delivery-targets">
                {(payload.targets ?? []).map((target) => {
                  const outcome = receiptsByTarget.get(target.targetId);
                  return (
                    <li
                      key={target.targetId}
                      data-outcome={
                        outcome ??
                        (['completed', 'failed'].includes(payload.status ?? '')
                          ? 'unknown'
                          : 'pending')
                      }
                    >
                      {target.kind} · {target.destination} ·{' '}
                      {outcome === 'succeeded'
                        ? interfaceCopy('已送达')
                        : outcome === 'failed'
                          ? interfaceCopy('发送失败')
                          : outcome === 'unknown'
                            ? interfaceCopy('结果待核对')
                            : ['completed', 'failed'].includes(payload.status ?? '')
                              ? interfaceCopy('结果待核对')
                              : interfaceCopy('待发送')}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        );
      }
      case 'resource_notice': {
        const payload = payloadOf(item);
        // Content relations carry their own honest summary (supersedes
        // invalidates older-version validations).
        // An update only matters here when earlier checks no longer hold.
        if (payload.fromContentRef || payload.relation === 'supersedes') {
          return payload.staled ? (
            <p key={item.itemId} className="sess-notice-item" data-kind="resource_notice">
              {interfaceCopy('文件已更新。 依赖旧版本的验证需要重新检查。')}
            </p>
          ) : null;
        }
        if (payload.lastEventType === 'resource.unlinked') {
          return (
            <p key={item.itemId} className="sess-notice-item" data-kind="resource_notice">
              {interfaceCopy('已移除文件引用。')}
            </p>
          );
        }
        // Attachments already appear with their message; ordinary resource links
        // remain in the session ledger without adding a second timeline entry.
        return null;
      }
      case 'plan':
        return <PlanItem key={item.itemId} item={item} />;
      default: {
        const handoff = taskHandoffOf(item);
        if (handoff)
          return (
            <p key={item.itemId} className="sess-notice-item" data-kind="task-handoff">
              {interfaceCopy(taskHandoffLabel(handoff.mode))}
              <span className="sess-task-handoff-text">{handoff.task}</span>
              {handoff.reason ? (
                <span className="sess-task-handoff-reason">{handoff.reason}</span>
              ) : null}
            </p>
          );
        if (payloadOf(item).memory) {
          return !remoteSession ? (
            <PluginSurface
              key={item.itemId}
              slot="session.event"
              event={{
                kind: 'memory',
                sessionId: item.sessionId,
                callItemId: payloadOf(item).memory!.callItemId
              }}
            />
          ) : null;
        }
        if (payloadOf(item).decision) {
          const decision = payloadOf(item).decision!;
          if (decision.providerKind !== 'human' && decision.status === 'applied') return null;
          if (
            decision.providerKind === 'human' &&
            decision.id &&
            ['pending', 'answered'].includes(decision.status)
          ) {
            return !remoteSession ? (
              <HumanDecisionPanel
                key={item.itemId}
                sessionId={item.sessionId}
                decisionId={decision.id}
              />
            ) : null;
          }
          const summary = decisionSummary(decision);
          if (!summary) return null;
          return (
            <p key={item.itemId} className="sess-notice-item" data-kind="decision">
              {summary}
            </p>
          );
        }
        if (payloadOf(item).modelMessageProjection) {
          const payload = payloadOf(item);
          const message =
            payload.status === 'canceled'
              ? interfaceCopy('已停止。')
              : payload.status === 'failed'
                ? knownFailureText(payload)
                : undefined;
          return message ? (
            <StatusNotice
              as="div"
              tone="info"
              key={item.itemId}
              className="sess-message-bubble"
              role="status"
            >
              <SessionMessageText text={message} />
            </StatusNotice>
          ) : null;
        }
        if (payloadOf(item).skillUpgradeId && !remoteSession)
          return (
            <div key={item.itemId}>
              <p className="sess-notice-item">{payloadOf(item).text ?? payloadOf(item).summary}</p>
              <SkillUpgradeItem
                item={item}
                requestId={payloadOf(item).skillUpgradeId!}
                onChanged={onSurfaceApplied}
              />
            </div>
          );
        // notice / resource_notice and any future kind: readable line.
        return (
          <p key={item.itemId} className="sess-notice-item" data-kind={item.kind}>
            {payloadOf(item).text ?? payloadOf(item).summary ?? item.kind}
          </p>
        );
      }
    }
  };

  return (
    <TimelineRound
      anchor={round.key}
      showPin={showPin}
      head={
        round.head
          ? {
              item: round.head,
              actions: renderUserActions({
                item: round.head,
                presentation,
                onRestore,
                draft,
                restoring,
                restoreDisabled,
                branching
              }),
              undo: renderRestoreButton({
                item: round.head,
                onRestore,
                draft,
                restoring,
                restoreDisabled,
                branching
              })
            }
          : undefined
      }
    >
      <QuestionResultSequence entries={round.entries} renderEntry={renderEntry} />
      {awaitingTurn ? (
        <AgentTurn
          compact={presentation === 'assistant'}
          hoistLivePlan={hoistLivePlan}
          showInlineProgress={awaitingTurn.key !== runningTurnKey}
          turn={awaitingTurn}
          profile={turnAgentProfile(awaitingTurn, items) ?? agentProfile}
          renderEntry={renderEntry}
          state={state}
          items={items}
          toolPreviews={toolPreviews}
        />
      ) : null}
    </TimelineRound>
  );
}, areSessionRoundPropsEqual);

export default function SessionTimeline({
  presentation = 'full',
  collaboration,
  hoistLivePlan = false,
  backgroundRunIds = EMPTY_BACKGROUND_RUN_IDS,
  connectionRequests = EMPTY_CONNECTION_REQUESTS,
  state,
  agentProfile,
  supplementalEntries = EMPTY_SUPPLEMENTAL_ENTRIES,
  processDefinitions,
  renderInteraction,
  callExtensions,
  openBrowserResource,
  draft,
  sessionKey = state.session?.id ?? 'new',
  bottomRequest = 0,
  inheritedMessages = EMPTY_INHERITED_MESSAGES,
  showForkOrigin = true,
  hasOlder = false,
  loadingOlder = false,
  olderHistoryFailed = false,
  onLoadOlder,
  onSurfaceApplied,
  onOpenArtifact,
  onBranch,
  onContinueRead,
  branching,
  onRestore,
  restoring,
  restoreDisabled,
  onOpenSession,
  children,
  tail
}: SessionTimelineProps): JSX.Element {
  const remoteSession = useRemoteSession();
  const viewer = useContext(AuthContext)?.user;
  const interfaceLanguage = useInterfaceLanguage();
  const { assembler, registrations } = useMemo(
    () => ({
      assembler: new ConversationAssembler(new ConversationRegistry()),
      registrations: new Map<
        string,
        { present: ConversationDefinition['present']; dispose: () => void }
      >()
    }),
    [sessionKey, state.policyRevision]
  );
  // Contribution arrays are recomposed by the page. Preserve node caches when
  // their definitions are unchanged, and dispose only removed/changed owners.
  const definitions = new Map(
    (processDefinitions ?? []).map((definition) => [definition.kind, definition])
  );
  for (const [kind, registration] of registrations) {
    if (definitions.get(kind)?.present === registration.present) continue;
    registration.dispose();
    registrations.delete(kind);
  }
  for (const [kind, definition] of definitions) {
    if (!registrations.has(kind))
      registrations.set(kind, {
        present: definition.present,
        dispose: assembler.registry.register(definition)
      });
  }
  const actionHandlersRef = useRef({
    onSurfaceApplied,
    onOpenArtifact,
    onBranch,
    onContinueRead,
    openBrowserResource,
    onRestore,
    onLoadOlder,
    collaborationOnOpen: collaboration?.onOpen
  });
  useLayoutEffect(() => {
    actionHandlersRef.current = {
      onSurfaceApplied,
      onOpenArtifact,
      onBranch,
      onContinueRead,
      openBrowserResource,
      onRestore,
      onLoadOlder,
      collaborationOnOpen: collaboration?.onOpen
    };
  });
  const handleSurfaceApplied = useCallback(() => {
    actionHandlersRef.current.onSurfaceApplied();
  }, []);
  const handleOpenArtifact = useCallback(
    (...args: [resourceId: string, versionRef: string, mode?: 'snapshot']) => {
      actionHandlersRef.current.onOpenArtifact?.(...args);
    },
    []
  );
  const handleBranch = useCallback((from: BranchFrom) => {
    actionHandlersRef.current.onBranch?.(from);
  }, []);
  const handleContinueRead = useCallback(
    (callId: string) => actionHandlersRef.current.onContinueRead?.(callId) ?? Promise.resolve(),
    []
  );
  const handleOpenBrowserResource = useCallback(async (resourceId: string) => {
    const open = actionHandlersRef.current.openBrowserResource;
    if (!open) throw new Error(interfaceCopy('本次运行的网页已不可用。'));
    await open(resourceId);
  }, []);
  const handleRestore = useCallback((inputSeq: number) => {
    actionHandlersRef.current.onRestore?.(inputSeq);
  }, []);
  const handleLoadOlder = useCallback(
    () => actionHandlersRef.current.onLoadOlder?.() ?? Promise.resolve(),
    []
  );
  const handleCollaborationOpen = useCallback((key: string, name: string) => {
    actionHandlersRef.current.collaborationOnOpen?.(key, name);
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);
  const programmaticTop = useRef<number | undefined>(undefined);
  const previousScrollTop = useRef(0);
  const touchStartY = useRef<number | undefined>(undefined);
  const historyWheel = useRef<{ at: number; requested: boolean } | undefined>(undefined);
  const prefetchingHistory = useRef(false);
  const previousSessionKey = useRef(sessionKey);
  const setFollowing = (following: boolean) => {
    if (following) prefetchingHistory.current = false;
    pinnedRef.current = following;
    setPinned(following);
  };
  const moveTo = (top: number) => {
    const node = scrollRef.current;
    if (!node) return;
    const target = Math.max(0, Math.min(top, node.scrollHeight - node.clientHeight));
    if (Math.abs(node.scrollTop - target) <= 1) return;
    node.scrollTop = target;
    programmaticTop.current = node.scrollTop;
    previousScrollTop.current = node.scrollTop;
  };
  const followBottom = () => {
    const node = scrollRef.current;
    if (!node || !pinnedRef.current) return;
    const bottom = node.scrollHeight - node.clientHeight;
    const projection = contentRef.current?.lastElementChild;
    const lastRound = projection?.classList.contains('sess-chat-projection')
      ? projection.lastElementChild
      : null;
    if (bottom > 0 && lastRound?.matches('.sess-round')) {
      const round = lastRound.getBoundingClientRect();
      const tailHeight = node.lastElementChild?.getBoundingClientRect().height ?? 0;
      // The column's bottom padding should not push a question out of a viewport
      // that can show the entire latest exchange above the status row.
      if (round.height > 0 && round.height <= node.clientHeight - tailHeight) {
        const start = node.scrollTop + round.top - node.getBoundingClientRect().top;
        moveTo(Math.min(bottom, start));
        return;
      }
    }
    moveTo(bottom);
  };
  const [newContent, setNewContent] = useState(false);
  const olderRequest = useRef<Promise<void> | undefined>(undefined);
  const olderRequestBoundary = useRef<'question' | undefined>(undefined);
  const readingPosition = useRef<{
    anchors: { element: HTMLElement; attribute: string; key: string; offset: number }[];
    height: number;
    top: number;
  }>(undefined);
  const rememberPosition = () => {
    const node = scrollRef.current;
    if (!node) return;
    const rootTop = node.getBoundingClientRect().top;
    const rootBottom = rootTop + node.clientHeight;
    const rounds = contentRef.current?.querySelectorAll<HTMLElement>(
      ':scope > .sess-chat-projection > .sess-round[data-timeline-anchor]'
    );
    const round = rounds?.[firstTimelineEdgeAfter(rounds, rootTop, 'bottom')];
    const anchors: NonNullable<typeof readingPosition.current>['anchors'] = [];
    if (round) {
      // A prepended question may regroup or replace the round. Keep the identities of
      // the visible message and process rows so they survive that reconstruction.
      for (const element of round.querySelectorAll<HTMLElement>(readingAnchorSelector)) {
        const rect = element.getBoundingClientRect();
        if (rect.bottom <= rootTop || rect.top >= rootBottom || rect.bottom <= rect.top) continue;
        const attribute = readingAnchorAttributes.find((name) => element.hasAttribute(name))!;
        const key = element.getAttribute(attribute)!;
        if (anchors.some((anchor) => anchor.key === key)) continue;
        anchors.push({ element, attribute, key, offset: rect.top - rootTop });
        if (anchors.length === 2) break;
      }
      anchors.push({
        element: round,
        attribute: 'data-timeline-anchor',
        key: round.dataset.timelineAnchor!,
        offset: round.getBoundingClientRect().top - rootTop
      });
    }
    readingPosition.current = { anchors, height: node.scrollHeight, top: node.scrollTop };
  };
  const previousContent = useRef<{
    items: SessionItemView[];
    firstItemId: string | undefined;
    previews: Record<string, string>;
    ready: boolean;
    inheritedCount: number;
  }>(undefined);
  const followThreshold = 96;
  const wheelIdleMs = 180;
  const requestOlder = (until?: 'question') => {
    if (!hasOlder || loadingOlder || olderRequest.current || !onLoadOlder) return false;
    const request = onLoadOlder(until);
    olderRequest.current = request;
    olderRequestBoundary.current = until;
    const release = () => {
      if (olderRequest.current === request) olderRequest.current = undefined;
    };
    void request.then(release, release);
    return true;
  };
  const requestOlderForScroll = () => {
    const wheel = historyWheel.current;
    if (wheel && performance.now() - wheel.at <= wheelIdleMs) {
      if (!wheel.requested) wheel.requested = requestOlder();
      return;
    }
    requestOlder();
  };
  const readEarlierAtEdge = (
    node: HTMLDivElement,
    target: EventTarget,
    request: () => void = requestOlder
  ) => {
    if (!hasOlder || olderHistoryFailed || node.scrollTop > 1) return;
    for (
      let inner = target instanceof HTMLElement ? target : null;
      inner && inner !== node;
      inner = inner.parentElement
    ) {
      if (inner.scrollTop > 1 && /auto|scroll|overlay/.test(getComputedStyle(inner).overflowY))
        return;
    }
    setFollowing(false);
    prefetchingHistory.current = true;
    rememberPosition();
    request();
  };

  const items = useMemo(() => orderedItems(state), [state.items, state.itemOrder, state.inputs]);
  const pluginsByItemId = useMemo(
    () => new Map(sessionPluginRows(items).map((row) => [row.itemId, row] as const)),
    [items]
  );
  const failureCards = useMemo(() => {
    const retained = new Set<string>();
    const runs = new Set<string>();
    const taskReports = new Map<string, 'delivered' | 'missing'>();
    const answeredRuns = new Set<string>();
    for (const item of items) {
      if (item.kind !== 'agent_message') continue;
      const { runId, phase, text } = payloadOf(item);
      if (runId && phase === 'final_answer' && typeof text === 'string' && text.trim())
        answeredRuns.add(runId);
    }
    for (const item of items) {
      const runId = payloadOf(item).runId;
      if (isTaskBlockSettlement(item, items)) {
        taskReports.set(item.itemId, runId && answeredRuns.has(runId) ? 'delivered' : 'missing');
        continue;
      }
      if (!retainsFailedWork(item, items)) continue;
      retained.add(item.itemId);
      if (runId) runs.add(runId);
    }
    return { retained, runs, taskReports };
  }, [items]);
  const memberRequests = useMemo(
    () =>
      new Map(
        items.flatMap((item) =>
          item.sessionId === state.session?.id &&
          item.kind === 'user_message' &&
          item.requestedExecution
            ? [[item.requestedExecution.runId, item] as const]
            : []
        )
      ),
    [items, state.session?.id]
  );
  const deliveredFilesByRun = useMemo(() => {
    const files = new Map<string, string[]>();
    for (const item of items) {
      if (item.kind !== 'agent_message') continue;
      const payload = payloadOf(item);
      const media =
        payload.lastEventType === 'plugin.delivery'
          ? payload.pluginDelivery
          : payload.lastEventType === 'application.delivery'
            ? payload.applicationDelivery
            : undefined;
      if (!payload.runId || !media?.artifactId) continue;
      const ids = files.get(payload.runId) ?? [];
      ids.push(media.artifactId);
      if (media.evidenceId) ids.push(media.evidenceId);
      for (const file of media.attachments ?? []) ids.push(file.artifactId);
      files.set(payload.runId, ids);
    }
    return files;
  }, [items]);
  const savedPages = useMemo(() => savedPageMessages(items), [items]);
  const conversation = useMemo(
    () => assembleSessionConversation(state, assembler, items),
    [state, assembler, items, processDefinitions]
  );
  const entries = useMemo(
    () =>
      withMemberArrivals(
        presentationEntries(
          state,
          conversation,
          failureCards.retained,
          connectionRequests,
          items,
          failureCards.taskReports
        ),
        collaboration?.members ?? [],
        state
      ),
    [state, conversation, failureCards, collaboration?.members, connectionRequests, items]
  );
  const parallel = useMemo(() => parallelDelegations(items), [items]);
  const toolPreviews = useMemo(() => {
    const ids: string[] = [];
    for (const [id, preview] of Object.entries(state.previews)) {
      if (preview.tool) ids.push(id);
    }
    return ids.length ? new Set(ids) : EMPTY_TOOL_PREVIEWS;
  }, [state.previews]);
  // Incoming data, not reveal animation, scrolling, or an expanded disclosure.
  const receivedPreviews = useMemo(
    () =>
      Object.fromEntries<string>([
        ...Object.keys(state.previews).flatMap((id) =>
          (['text', 'reasoning_summary', 'tool'] as const).map((kind): [string, string] => [
            `${id}:${kind}`,
            previewText(state, id, kind)
          ])
        )
      ]),
    [state.previews]
  );

  useLayoutEffect(() => {
    if (previousSessionKey.current !== sessionKey) {
      previousSessionKey.current = sessionKey;
      previousContent.current = undefined;
      olderRequest.current = undefined;
      olderRequestBoundary.current = undefined;
      programmaticTop.current = undefined;
      previousScrollTop.current = scrollRef.current?.scrollTop ?? 0;
      touchStartY.current = undefined;
      historyWheel.current = undefined;
    }
    readingPosition.current = undefined;
    setFollowing(true);
    setNewContent(false);
    followBottom();
  }, [sessionKey, bottomRequest]);

  const updateReadingPosition = (node: HTMLDivElement) => {
    const top = node.scrollTop;
    const expected = programmaticTop.current;
    const delta = top - previousScrollTop.current;
    programmaticTop.current = undefined;
    previousScrollTop.current = top;
    if ((expected !== undefined && Math.abs(top - expected) <= 1) || delta === 0) return;

    const readingEarlier = delta < 0 && hasOlder && top <= Math.max(240, node.clientHeight);
    if (delta > 0) prefetchingHistory.current = false;
    const following =
      !readingEarlier && node.scrollHeight - top - node.clientHeight <= followThreshold;
    setFollowing(following);
    if (following) setNewContent(false);
    else rememberPosition();
    if (readingEarlier && !olderHistoryFailed) {
      prefetchingHistory.current = true;
      requestOlderForScroll();
    }
  };

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const previous = previousContent.current;
    const position = readingPosition.current;
    const historyPrepended =
      (previous?.firstItemId !== undefined && state.itemOrder.indexOf(previous.firstItemId) > 0) ||
      inheritedMessages.length > (previous?.inheritedCount ?? 0);
    if (historyPrepended && position && !pinnedRef.current) {
      // Measure the same visible row after pagination, independently of changes below it.
      const rootTop = node.getBoundingClientRect().top;
      let target = position.top + node.scrollHeight - position.height;
      for (const { element, attribute, key, offset } of position.anchors) {
        const current = element.isConnected
          ? element
          : Array.from(node.querySelectorAll(`[${attribute}]`)).find(
              (candidate) => candidate.getAttribute(attribute) === key
            );
        const rect = current?.getBoundingClientRect();
        if (!rect || rect.bottom <= rect.top) continue;
        target = node.scrollTop + rect.top - rootTop - offset;
        break;
      }
      moveTo(target);
      rememberPosition();
    }
    if (previous?.ready && !pinnedRef.current) {
      const known = new Map(previous.items.map((item) => [item.itemId, item.revision]));
      const lastKnownIndex = items.findLastIndex((item) => known.has(item.itemId));
      const changed = items.some(
        (item) => known.has(item.itemId) && known.get(item.itemId) !== item.revision
      );
      const appended = items.some(
        (item, index) => !known.has(item.itemId) && index > lastKnownIndex
      );
      if (
        changed ||
        appended ||
        Object.entries(receivedPreviews).some(
          ([key, text]) => text.length > 0 && text !== previous.previews[key]
        )
      )
        setNewContent(true);
    }
    previousContent.current = {
      items,
      firstItemId: state.itemOrder[0],
      previews: receivedPreviews,
      ready: state.status === 'ready',
      inheritedCount: inheritedMessages.length
    };
  }, [
    items,
    receivedPreviews,
    state.itemOrder,
    state.status,
    state.previews,
    pinned,
    inheritedMessages
  ]);

  useLayoutEffect(() => {
    followBottom();
  }, [state.items, state.inputs, inheritedMessages.length]);

  const streamingItemIds = Object.keys(state.previews);
  const lastEntry = entries.at(-1);
  // Keep progress visible between admission and the first execution step.
  const awaitingReply =
    lastEntry?.kind === 'item' &&
    lastEntry.item.kind === 'user_message' &&
    (state.liveRun != null ||
      (!state.session?.dispatchPaused &&
        state.inputs.some(
          (input) =>
            input.kind === 'advance' &&
            input.status === 'accepted' &&
            input.id === record(lastEntry.item.payload)?.inputId
        ))) &&
    !entries.some((entry) => entry.kind === 'turn' && entry.running);
  const awaitingRunId = liveRootRunId(state);
  const awaitingSince =
    (awaitingReply && awaitingRunId
      ? runInputStartTimes(state.inputs).get(awaitingRunId)
      : undefined) ?? (lastEntry?.kind === 'item' ? timeOf(lastEntry.item) : undefined);
  const awaitingTurn: TurnEntry | undefined = awaitingReply
    ? {
        kind: 'turn',
        key: 'awaiting',
        ...(awaitingRunId ? { runIds: [awaitingRunId] } : {}),
        inline: [],
        surfaces: [],
        files: [],
        notices: [],
        running: true,
        live: { kind: state.liveRun ? 'thinking' : 'starting' },
        ...(awaitingSince !== undefined ? { startedAt: awaitingSince } : {})
      }
    : undefined;
  const activeTurn = tail
    ? (awaitingTurn ??
      entries.findLast(
        (entry): entry is TurnEntry =>
          entry.kind === 'turn' &&
          entry.running &&
          (awaitingRunId
            ? !!entry.runIds?.includes(awaitingRunId)
            : entry.foregroundContinuation ||
              (!entry.background && !backgroundRunIds.some((id) => entry.runIds?.includes(id))))
      ))
    : undefined;
  const runningTurn =
    activeTurn &&
    activeTurn.live?.kind !== 'model-retry' &&
    liveTaskStatus(activeTurn.live ?? { kind: 'thinking' }) === 'running'
      ? activeTurn
      : undefined;
  // A question asked in one round splits into rounds of its own.
  const rounds = useMemo(() => {
    const grouped: { key: string; head?: SessionItemView; entries: PresentationEntry[] }[] = [];
    for (const entry of entries) {
      if (entry.kind === 'item' && entry.item.kind === 'user_message') {
        grouped.push({ key: entry.item.itemId, head: entry.item, entries: [] });
        continue;
      }
      if (!grouped.length) grouped.push({ key: 'lead', entries: [] });
      grouped.at(-1)!.entries.push(entry);
    }
    return grouped;
  }, [entries]);

  const memberRows = useMemo(
    () => memberActivityRows(collaboration?.members ?? [], state, viewer),
    [collaboration?.members, state.items, viewer, interfaceLanguage]
  );
  const memberRowsByKey = useMemo(
    () => (memberRows.length ? new Map(memberRows.map((r) => [r.key, r])) : EMPTY_MEMBER_ROWS),
    [memberRows]
  );
  const rosterHistoryKey = useRef<string | undefined>(undefined);
  const fillHistory = useEffectEvent(() => {
    const node = scrollRef.current;
    if (
      draft ||
      presentation !== 'full' ||
      state.status !== 'ready' ||
      !hasOlder ||
      loadingOlder ||
      olderHistoryFailed ||
      !node?.clientHeight
    )
      return;

    // Keep a screen of history available on open. While browsing, replenish before
    // reaching the top and leave room for more than one scroll gesture.
    const needsHistoryBuffer = pinnedRef.current
      ? node.scrollHeight < 2 * node.clientHeight
      : prefetchingHistory.current && node.scrollTop < 2 * node.clientHeight;
    if (!needsHistoryBuffer) prefetchingHistory.current = false;
    const lead = rounds[0]?.key === 'lead' ? rounds[0] : undefined;
    const leadBounds =
      pinnedRef.current && lead
        ? node.querySelector('[data-timeline-anchor="lead"]')?.getBoundingClientRect()
        : undefined;
    // The visible start can be a reply whose admitted question is on an older page.
    const leadTurns = lead?.entries.filter(
      (entry): entry is TurnEntry => entry.kind === 'turn' && !entry.background
    );
    const needsRoundStart =
      leadBounds !== undefined &&
      leadBounds.bottom > node.getBoundingClientRect().top &&
      (needsHistoryBuffer || leadBounds.bottom - leadBounds.top <= node.clientHeight) &&
      !!leadTurns?.length &&
      (leadTurns.some(
        (turn) =>
          turn.inputSeq !== undefined &&
          !rounds.some(
            ({ head }) =>
              head && (head.process?.inputSeq ?? payloadOf(head).inputSeq) === turn.inputSeq
          )
      ) ||
        (rounds.length === 1 &&
          state.inputs.some(
            (input) =>
              input.kind !== 'context' &&
              input.status !== 'queued' &&
              input.status !== 'withdrawn' &&
              !state.items[`input:${input.id}`]
          )));
    // A collaboration can start before the visible window even if the viewport is full.
    const needsRosterContext =
      memberRows.length > 0 && lead && rosterHistoryKey.current !== sessionKey;
    if (
      (needsHistoryBuffer || needsRoundStart || needsRosterContext) &&
      requestOlder(needsRoundStart ? 'question' : undefined) &&
      needsRosterContext
    )
      rosterHistoryKey.current = sessionKey;
  });

  // Each page can change the cursor without changing geometry. Check again once it settles.
  useEffect(() => {
    fillHistory();
  }, [
    draft,
    presentation,
    sessionKey,
    state.status,
    rounds,
    inheritedMessages,
    loadingOlder,
    hasOlder,
    olderHistoryFailed,
    memberRows.length,
    onLoadOlder
  ]);

  // Files and previews can resolve later, and the available height changes with the window.
  useEffect(() => {
    if (!contentRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      followBottom();
      fillHistory();
    });
    observer.observe(contentRef.current);
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, []);

  const inheritedRounds = useMemo(() => {
    const grouped: {
      key: string;
      head?: SessionForkOriginView['messages'][number];
      replies: SessionForkOriginView['messages'];
    }[] = [];
    for (const message of inheritedMessages) {
      if (message.role === 'input' || grouped.length === 0)
        grouped.push({
          key: `inherited:${message.index}`,
          ...(message.role === 'input' ? { head: message } : {}),
          replies: []
        });
      if (message.role === 'agent') grouped[grouped.length - 1]!.replies.push(message);
    }
    return grouped;
  }, [inheritedMessages]);

  const [pinnedQuestion, setPinnedQuestion] = useState<string>();
  const inheritedNavEntries = useMemo<SessionNavigationEntry[]>(
    () =>
      draft
        ? []
        : inheritedRounds.map((round) => ({
            key: round.key,
            question: round.head?.text || interfaceCopy('历史回复'),
            answer: round.replies.map((reply) => reply.text).join('\n')
          })),
    [draft, inheritedRounds, interfaceLanguage]
  );
  const navCacheRef = useRef<{
    items: typeof items;
    inputs: typeof state.inputs;
    conversationEvents: typeof state.conversationEvents;
    session: typeof state.session;
    policyRevision: typeof state.policyRevision;
    liveRun: typeof state.liveRun;
    connectionRequests: typeof connectionRequests;
    collaborationMembers: NonNullable<typeof collaboration>['members'] | undefined;
    processDefinitions: typeof processDefinitions;
    draft: typeof draft;
    interfaceLanguage: typeof interfaceLanguage;
    byRoundKey: Map<
      string,
      {
        head: SessionItemView | undefined;
        answerItems: (SessionItemView | undefined)[];
        nav: SessionNavigationEntry | null;
      }
    >;
  }>(undefined);
  const navigationEntries = useMemo(() => {
    const cache = navCacheRef.current;
    if (
      !cache ||
      cache.items !== items ||
      cache.inputs !== state.inputs ||
      cache.conversationEvents !== state.conversationEvents ||
      cache.session !== state.session ||
      cache.policyRevision !== state.policyRevision ||
      cache.liveRun !== state.liveRun ||
      !sameConnectionRequests(cache.connectionRequests, connectionRequests) ||
      cache.collaborationMembers !== collaboration?.members ||
      !sameProcessDefinitions(cache.processDefinitions, processDefinitions) ||
      cache.draft !== draft ||
      cache.interfaceLanguage !== interfaceLanguage
    ) {
      navCacheRef.current = {
        items,
        inputs: state.inputs,
        conversationEvents: state.conversationEvents,
        session: state.session,
        policyRevision: state.policyRevision,
        liveRun: state.liveRun,
        connectionRequests,
        collaborationMembers: collaboration?.members,
        processDefinitions,
        draft,
        interfaceLanguage,
        byRoundKey: new Map()
      };
    }
    const byRoundKey = navCacheRef.current!.byRoundKey;
    const textOf = (entry: TimelineEntry | undefined): string => {
      if (!entry) return '';
      if (entry.kind === 'preview') return previewText(state, entry.itemId);
      return (
        payloadOf(entry.item).text ??
        payloadOf(entry.item).excerpt ??
        payloadOf(entry.item).summary ??
        ''
      );
    };
    const result: SessionNavigationEntry[] = [...inheritedNavEntries];
    for (const round of rounds) {
      let roundLiveOrPreview = false;
      const answerItems: (SessionItemView | undefined)[] = [];
      for (const entry of round.entries) {
        if (entry.kind === 'preview') {
          roundLiveOrPreview = true;
          break;
        }
        if (entry.kind === 'turn') {
          if (entry.running || entry.answer?.kind === 'preview') {
            roundLiveOrPreview = true;
            break;
          }
          answerItems.push(entry.answer?.item);
        } else if (entry.item.kind === 'agent_message') {
          answerItems.push(entry.item);
        }
      }
      if (!roundLiveOrPreview) {
        const cached = byRoundKey.get(round.key);
        if (
          cached &&
          cached.head === round.head &&
          cached.answerItems.length === answerItems.length &&
          cached.answerItems.every((item, idx) => item === answerItems[idx])
        ) {
          if (cached.nav) result.push(cached.nav);
          continue;
        }
      }
      const answer = round.entries
        .flatMap((entry) => {
          if (entry.kind === 'turn') return textOf(entry.answer);
          if (entry.kind === 'preview' || entry.item.kind === 'agent_message') return textOf(entry);
          return [];
        })
        .filter(Boolean)
        .join('\n');
      if (!round.head && !answer) {
        if (!roundLiveOrPreview)
          byRoundKey.set(round.key, { head: round.head, answerItems, nav: null });
        continue;
      }
      const nav: SessionNavigationEntry = {
        key: round.key,
        question: round.head
          ? messageTextOf(round.head) || interfaceCopy('附件消息')
          : interfaceCopy('会话回复'),
        answer,
        item:
          round.head &&
          payloadOf(round.head).origin !== 'goal-continuation' &&
          !payloadOf(round.head).rejected &&
          messageTextOf(round.head)
            ? round.head
            : undefined
      };
      if (!roundLiveOrPreview) byRoundKey.set(round.key, { head: round.head, answerItems, nav });
      result.push(nav);
    }
    return result;
  }, [
    draft,
    inheritedNavEntries,
    rounds,
    state,
    items,
    connectionRequests,
    collaboration?.members,
    processDefinitions,
    interfaceLanguage
  ]);
  const questionKeys = JSON.stringify(
    [...inheritedRounds, ...rounds].filter((round) => round.head).map((round) => round.key)
  );
  useEffect(() => {
    setPinnedQuestion(undefined);
    const root = scrollRef.current;
    const questions = contentRef.current?.querySelectorAll<HTMLElement>(
      ':scope > .sess-chat-projection > .sess-round > .sess-round-question'
    );
    if (!root || !questions?.length) return;
    let frame: number | undefined;
    const update = () => {
      const viewport = root.getBoundingClientRect();
      const first = firstTimelineEdgeAfter(questions, viewport.top, 'bottom');
      const next = questions[first]?.getBoundingClientRect();
      if (next && next.top < viewport.bottom) {
        setPinnedQuestion(undefined);
        return;
      }
      const previous = questions[first - 1];
      setPinnedQuestion(
        previous && previous.getBoundingClientRect().height > 0
          ? previous.closest<HTMLElement>('.sess-round')?.dataset.timelineAnchor
          : undefined
      );
    };
    const scheduleUpdate = () => {
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        update();
      });
    };
    // A jump can move a question past both edges without an intersection callback.
    update();
    root.addEventListener('scroll', scheduleUpdate, { passive: true });
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(scheduleUpdate, { root, threshold: 0 });
    questions.forEach((node) => observer?.observe(node));
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      root.removeEventListener('scroll', scheduleUpdate);
      observer?.disconnect();
    };
  }, [questionKeys, sessionKey]);

  const previewTargets = useMemo(() => collectPreviewTargetFacts(state.previews), [state.previews]);
  const visibleRounds = presentation === 'assistant' ? rounds.slice(-1) : rounds;
  const lastRoundKey = rounds.at(-1)?.key;
  const openingHistory =
    !draft &&
    (state.status === 'idle' || state.status === 'loading') &&
    !items.length &&
    !inheritedMessages.length &&
    !supplementalEntries.length &&
    !streamingItemIds.length;
  const scrollHint = !pinned ? (
    <ConversationContentButton
      kind="scroll-hint"
      className="sess-new-content"
      data-new={newContent || undefined}
      aria-label={newContent ? interfaceCopy('有新内容') : interfaceCopy('滚动到底部')}
      title={newContent ? interfaceCopy('有新内容，回到底部') : interfaceCopy('滚动到底部')}
      onClick={() => {
        setFollowing(true);
        followBottom();
        setNewContent(false);
      }}
    >
      <ArrowDown size={15} aria-hidden />
      {newContent ? <span>{interfaceCopy('有新内容')}</span> : null}
    </ConversationContentButton>
  ) : null;

  const timeline = (
    <div className="sess-timeline-frame" data-presentation={presentation}>
      {!draft && presentation !== 'assistant' ? (
        <SessionNavigation
          key={sessionKey}
          entries={navigationEntries}
          scrollRef={scrollRef}
          contentRef={contentRef}
          hasOlder={hasOlder}
          loadingOlder={loadingOlder}
          onLoadOlder={onLoadOlder}
          onNavigate={(key) => {
            const root = scrollRef.current;
            const target = Array.from(
              root?.querySelectorAll<HTMLElement>('.sess-round') ?? []
            ).find((node) => node.dataset.timelineAnchor === key);
            if (!root || !target) return;
            setFollowing(false);
            moveTo(
              root.scrollTop +
                target.getBoundingClientRect().top -
                root.getBoundingClientRect().top -
                16
            );
            rememberPosition();
          }}
        />
      ) : null}
      <div
        className="sess-scroll"
        ref={scrollRef}
        tabIndex={hasOlder ? 0 : -1}
        aria-label={interfaceCopy('会话时间线')}
        data-following={pinned || undefined}
        onScroll={(event) => updateReadingPosition(event.currentTarget)}
        onWheel={(event) => {
          if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
          const at = performance.now();
          const previous = historyWheel.current;
          // Wheel and scroll events from one physical gesture share a request,
          // including momentum events arriving after the request has completed.
          historyWheel.current = {
            at,
            requested: !!previous && at - previous.at <= wheelIdleMs && previous.requested
          };
          if (event.deltaY < 0 && !historyWheel.current.requested)
            readEarlierAtEdge(event.currentTarget, event.target, requestOlderForScroll);
        }}
        onTouchStart={(event) => {
          touchStartY.current = event.touches.length === 1 ? event.touches[0].clientY : undefined;
        }}
        onTouchMove={(event) => {
          if (event.touches.length !== 1) touchStartY.current = undefined;
          const start = touchStartY.current;
          if (start === undefined || event.touches[0].clientY - start < 10) return;
          if (event.currentTarget.scrollTop > 1) return;
          touchStartY.current = undefined;
          readEarlierAtEdge(event.currentTarget, event.target);
        }}
        onKeyDown={(event) => {
          if (
            !event.defaultPrevented &&
            event.target === event.currentTarget &&
            (['ArrowUp', 'Home', 'PageUp'].includes(event.key) ||
              (event.key === ' ' && event.shiftKey))
          )
            readEarlierAtEdge(event.currentTarget, event.target);
        }}
      >
        {openingHistory ? (
          <div className="sess-history-opening">
            <StatusNotice as="span" tone="loading" className="sess-muted" role="status">
              {interfaceCopy('正在读取会话记录…')}
            </StatusNotice>
          </div>
        ) : null}
        {hasOlder ? (
          <div className="sess-history-edge">
            {loadingOlder ? (
              <StatusNotice as="span" tone="loading" className="sess-muted" role="status">
                {interfaceCopy('正在加载历史消息…')}
              </StatusNotice>
            ) : olderHistoryFailed ? (
              <>
                <StatusNotice as="span" tone="error" role="status">
                  {interfaceCopy('历史消息加载失败')}
                </StatusNotice>
                <ActionButton
                  size="small"
                  htmlType="button"
                  onClick={() => requestOlder(olderRequestBoundary.current)}
                >
                  {interfaceCopy('重试')}
                </ActionButton>
              </>
            ) : null}
          </div>
        ) : null}
        <div
          className="sess-column"
          ref={contentRef}
          onClickCapture={(event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            const toggle = target.closest('summary, button[aria-expanded]');
            if (!toggle || toggle.getAttribute('aria-disabled') === 'true') return;
            setFollowing(false);
            programmaticTop.current = undefined;
            rememberPosition();
          }}
        >
          <div className="sess-chat-projection">
            {state.session?.nativeHistory?.state === 'unavailable' && (
              <StatusNotice as="p" tone="info" className="sess-muted" role="status">
                {interfaceCopy('历史暂未加载，请刷新重试。')}
              </StatusNotice>
            )}
            {state.session?.nativeHistory?.truncated && (
              <StatusNotice as="p" tone="info" className="sess-muted" role="status">
                {interfaceCopy('当前显示部分历史。')}
              </StatusNotice>
            )}
            {(draft || (state.status === 'ready' && !state.session?.forkOrigin)) &&
            !state.session?.personalCompanion &&
            !state.session?.externalAgent &&
            !inheritedMessages.length &&
            !supplementalEntries.length &&
            items.length === 0 &&
            !streamingItemIds.length ? (
              <div className="sess-empty">
                <p>{interfaceCopy('还没有消息')}</p>
              </div>
            ) : null}
            {!draft
              ? inheritedRounds.map((round) => (
                  <TimelineRound
                    key={round.key}
                    anchor={round.key}
                    showPin={pinnedQuestion === round.key}
                    head={
                      round.head
                        ? {
                            text: round.head.text,
                            actions: (
                              <div className="sess-message-actions">
                                <CopyButton
                                  text={round.head.text}
                                  label={interfaceCopy('复制消息')}
                                />
                              </div>
                            )
                          }
                        : undefined
                    }
                  >
                    {round.replies.length > 0 && (
                      <article
                        className="sess-turn"
                        aria-label={interfaceCopy('{{v0}} 的回复', {
                          v0: agentProfile?.name || 'KeeCo'
                        })}
                      >
                        {round.replies.map((message) => (
                          <div
                            className="sess-inherited-reply"
                            key={message.index}
                            data-chat-anchor-key={`inherited:${message.index}`}
                          >
                            <AgentMessageItem text={message.text} />
                            <div className="sess-turn-actions">
                              <CopyButton text={message.text} label={interfaceCopy('复制回复')} />
                            </div>
                          </div>
                        ))}
                      </article>
                    )}
                  </TimelineRound>
                ))
              : null}
            {state.session?.forkOrigin && showForkOrigin && !draft ? (
              <ForkOrigin origin={state.session.forkOrigin} onOpenSession={onOpenSession} />
            ) : null}
            {[
              ...visibleRounds.map((round) => {
                const isLastRound = round.key === lastRoundKey;
                const roundAwaitingTurn = isLastRound ? awaitingTurn : undefined;
                const isLive = roundIsLive(round, roundAwaitingTurn, isLastRound, previewTargets);
                return {
                  key: round.key,
                  at: String(
                    (round.head?.payload as { timelineAt?: string } | undefined)?.timelineAt ??
                      (round.entries[0]?.kind === 'item'
                        ? (round.entries[0].item.payload as { timelineAt?: string })?.timelineAt
                        : round.entries[0]?.kind === 'turn' &&
                            round.entries[0].startedAt !== undefined
                          ? new Date(round.entries[0].startedAt).toISOString()
                          : undefined) ??
                      state.session?.createdAt ??
                      ''
                  ),
                  node: (
                    <SessionRoundRow
                      key={round.key}
                      round={round}
                      sessionKey={sessionKey}
                      showPin={pinnedQuestion === round.key}
                      awaitingTurn={roundAwaitingTurn}
                      isLive={isLive}
                      state={state}
                      items={items}
                      receivedPreviews={isLive ? receivedPreviews : EMPTY_RECEIVED_PREVIEWS}
                      toolPreviews={isLive ? toolPreviews : EMPTY_TOOL_PREVIEWS}
                      conversationById={conversation.byId}
                      pluginsByItemId={pluginsByItemId}
                      failureCards={failureCards}
                      memberRequests={memberRequests}
                      deliveredFilesByRun={deliveredFilesByRun}
                      savedPages={savedPages}
                      parallel={parallel}
                      memberRowsByKey={memberRowsByKey}
                      collaborationMembers={collaboration?.members}
                      collaborationOnOpen={
                        collaboration?.onOpen ? handleCollaborationOpen : undefined
                      }
                      connectionRequests={connectionRequests}
                      backgroundRunIds={backgroundRunIds}
                      processDefinitions={processDefinitions}
                      presentation={presentation}
                      hoistLivePlan={hoistLivePlan}
                      runningTurnKey={runningTurn?.key}
                      agentProfile={agentProfile}
                      callExtensions={callExtensions}
                      openBrowserResource={
                        openBrowserResource ? handleOpenBrowserResource : undefined
                      }
                      remoteSession={remoteSession}
                      draft={draft}
                      hasOlder={hasOlder}
                      loadingOlder={loadingOlder}
                      interfaceLanguage={interfaceLanguage}
                      branching={branching}
                      restoring={restoring}
                      restoreDisabled={restoreDisabled}
                      renderInteraction={renderInteraction}
                      onLoadOlder={onLoadOlder ? handleLoadOlder : undefined}
                      onSurfaceApplied={handleSurfaceApplied}
                      onOpenArtifact={onOpenArtifact ? handleOpenArtifact : undefined}
                      onBranch={onBranch ? handleBranch : undefined}
                      onContinueRead={onContinueRead ? handleContinueRead : undefined}
                      onRestore={onRestore ? handleRestore : undefined}
                    />
                  )
                };
              }),
              ...supplementalEntries
            ]
              .sort((a, b) => (supplementalEntries.length ? a.at.localeCompare(b.at) : 0))
              .map((entry) => (
                <Fragment key={entry.key}>{entry.node}</Fragment>
              ))}
          </div>
          {children}
        </div>
        <div className="sess-scroll-tail">{tail ? tail(scrollHint, runningTurn) : scrollHint}</div>
      </div>
    </div>
  );
  if (
    !remoteSession &&
    !hasMobileNativeCarrier() &&
    viewer?.kind === 'local-owner' &&
    state.session &&
    state.connection !== 'revoked' &&
    items.some((item) => discussionAuthor(item)?.id === viewer.id)
  ) {
    return (
      <DecisionMarkers sessionId={state.session.id} revision={state.policyRevision}>
        {timeline}
      </DecisionMarkers>
    );
  }
  return timeline;
}
