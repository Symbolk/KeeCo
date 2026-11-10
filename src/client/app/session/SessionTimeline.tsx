import { callFamily } from './callPresentation';
import type { SessionTimelineEntry } from '@keeco/shared/pluginUI/session';
import { useRemoteSession } from './SessionAccess';
import { PluginSurface } from '@keeco/shared/pluginUI';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { GoalCompletion } from './GoalCompletion';
import { externalActivityName } from './callPresentation';
import { ModelOriginMark } from '@keeco/components/basic/ModelOriginMark';
import { MessageActionButton } from '@keeco/components/advanced/MessageActionButton';
import { copyTextToClipboard } from '@keeco/components/basic';
import { CopyButton as CopyTextButton } from '@keeco/components/basic/Controls';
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

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  CircleAlert,
  Check,
  Copy,
  Split,
  Lightbulb,
  ListChecks,
  Target,
  Loader2,
  Undo2,
  User
} from 'lucide-react';
import RunTree from './RunTree';
import CollaborationActivity from './CollaborationActivity';
import SessionNavigation, { type SessionNavigationEntry } from './SessionNavigation';
import { parallelDelegations, presentCall } from './callPresentation';
import ProcessDisclosure from './ProcessDisclosure';
import { ToolDraftCard, TurnLiveStatus, turnRuntimeInfo } from './LiveActivity';
import {
  presentationEntries,
  turnAgentProfile,
  timeOf,
  type PresentationEntry,
  type TimelineEntry,
  type TurnEntry
} from './timelinePresentation';
import SurfaceRenderer from '../genui/SurfaceRenderer';
import { AskQuestionResult } from '../genui/AskQuestion';
import { QuestionResultSequence } from './QuestionResultSequence';
import { ApprovalResult } from '../genui/ApprovalResult';
import { approvalResultStatus } from '../genui/approvalPresentation';
import { decisionSummary } from '../genui/decisionPresentation';
import HumanDecisionPanel from '../genui/HumanDecisionPanel';
import SkillUpgradeItem from './SkillUpgradeItem';
import ReplyFeedback from './ReplyFeedback';
import { completedReplyRun } from './productTaskObservations';
import { goalStatusLabels, goalAttentionText } from './goalPresentation';
import SessionMessageText from './SessionMessageText';
import { SessionAttachment } from './SessionAttachment';
import { ArtifactCard } from './ArtifactCard';
import { SessionResourceName } from './SessionResourceName';
import { useStreamReveal } from './useStreamReveal';
import { orderedItems, previewText, previewPhase, type SessionViewState } from './sessionReducer';
import { resolveBrandingAsset, useBranding } from '../../shared/branding';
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
  presentation?: 'full' | 'assistant';
  /** An existing task that continues alongside the conversation; presentation only. */
  backgroundRunIds?: readonly string[];
  supplementalEntries?: readonly SessionTimelineEntry[];
  agentProfile?: { name: string; avatarUrl?: string };
  children?: ReactNode;
  state: SessionViewState;
  draft: boolean;
  sessionKey?: string;
  bottomRequest?: number;
  inheritedMessages?: SessionForkOriginView['messages'];
  showForkOrigin?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  onSurfaceApplied: () => void;
  /** Opens a file in the artifact panel. */
  onOpenArtifact?: (resourceId: string, versionRef: string, mode?: 'snapshot') => void;
  onBranch?: (from: BranchFrom) => void;
  onRestore?: (inputSeq: number) => void;
  restoring?: number;
  restoreDisabled?: boolean;
  /** The branch being created, as `${placement}:${inputSeq}`. */
  branching?: string;
  onOpenSession?: (sessionId: string) => void;
}

interface ItemPayload {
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
  excerpt?: string;
  inputSeq?: number;
  rejected?: boolean;
  reason?: string;
  summary?: string;
  objective?: string;
  steps?: { text: string; status: string }[];
  text?: string;
  reasoning?: string;
  question?: string;
  answer?: string;
  surface?: SessionSurfaceView;
  surfaceId?: string;
  resourceId?: string;
  versionRef?: string;
  digest?: string;
  status?: string;
  skillUpgradeId?: string;
  failure?: { code?: string; message?: string } | null;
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

// Native runs settle with the provider's message only, so codes alone miss them.
const PROVIDER_FAILURES: readonly { code: string; message: RegExp; text: string }[] = [
  {
    code: 'model_dlp_input_denied',
    message: /^(?:model_dlp_input_denied|Model content policy denied the input)$/,
    get text() {
      return interfaceCopy('本次输入未通过所用模型资源的内容检查，尚未发送给模型。');
    }
  },
  {
    code: 'model_dlp_output_denied',
    message: /^(?:model_dlp_output_denied|Model content policy denied the output)$/,
    get text() {
      return interfaceCopy('模型响应未通过内容检查，未展示或作为后续工具输入。');
    }
  },
  {
    code: 'model_dlp_transport_unsupported',
    message:
      /^(?:model_dlp_transport_unsupported|Model content policy requires inspectable text input and output)$/,
    get text() {
      return interfaceCopy(
        '所用模型资源启用了内容检查，当前音频或媒体通道尚不能完成该检查，已拒绝本次调用。'
      );
    }
  },
  {
    code: 'model_dlp_policy_unavailable',
    message: /^(?:model_dlp_policy_unavailable|Model content policy unavailable)$/,
    get text() {
      return interfaceCopy('无法读取所用模型资源的内容规则，已暂停本次调用。请稍后重试。');
    }
  },
  {
    code: 'provider_authentication_failed',
    message: /^(?:provider_authentication_failed|model provider HTTP 401)$/i,
    get text() {
      return interfaceCopy(
        '模型服务认证失败，未能生成回复。请检查该模型服务的 API Key；如果使用企业提供的模型，请联系管理员更新凭据。也可以在输入框选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'provider_permission_denied',
    message: /^(?:provider_permission_denied|model provider HTTP 403)$/i,
    get text() {
      return interfaceCopy(
        '模型服务拒绝了访问。请检查该服务账号是否有权使用所选模型；企业提供的模型请联系管理员处理，或选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'provider_rate_limited',
    message: /^(?:provider_rate_limited|model provider HTTP 429)$/i,
    get text() {
      return interfaceCopy(
        '模型服务限制了本次请求。请稍后重新发送，或选择其他可用模型；若持续发生，请检查该服务的额度与调用限制。'
      );
    }
  },
  {
    code: 'provider_service_unavailable',
    message: /^(?:provider_service_unavailable|model provider HTTP 5\d\d)$/i,
    get text() {
      return interfaceCopy(
        '模型服务返回了服务端错误。请稍后重新发送，或在输入框选择其他可用模型。'
      );
    }
  },
  {
    code: 'provider_http_error',
    message: /^(?:provider_http_error|model provider HTTP \d{3})$/i,
    get text() {
      return interfaceCopy(
        '模型服务未接受本次请求，当前记录没有更具体的原因。请换一个可用模型，或请模型配置负责人检查服务端调用日志。'
      );
    }
  },
  {
    code: 'provider_unreachable',
    message: /^(?:provider_unreachable|Model provider request failed)$/i,
    get text() {
      return interfaceCopy(
        '无法连接模型服务。请检查网络与服务地址后重新发送，或选择其他可用模型。'
      );
    }
  },
  {
    code: 'provider_subscription_invalid',
    message: /^provider_subscription_invalid$/,
    get text() {
      return interfaceCopy(
        '模型服务的订阅或额度不可用。请由该模型配置负责人检查订阅状态，或选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'provider_context_exceeded',
    message: /^provider_context_exceeded$/,
    get text() {
      return interfaceCopy(
        '本次请求超出了模型的上下文容量。请减少附件或内容，或选择支持更长上下文的模型。'
      );
    }
  },
  {
    code: 'device_access_revoked',
    message: /device_access_revoked/,
    get text() {
      return interfaceCopy(
        '此设备的企业授权已撤销。已有聊天保留，请重新连接账号或选择其他模型后发送。'
      );
    }
  },
  {
    code: 'connected_model_not_authorized',
    message: /connected_model_not_authorized/,
    get text() {
      return interfaceCopy('此企业模型已停止授权，请检查企业连接或选择其他模型。');
    }
  },
  {
    code: 'connected_model_invalid_response',
    message: /^connected_model_invalid_response$/,
    get text() {
      return interfaceCopy(
        '模型连接返回了无法识别的响应。请检查连接服务是否正常，或选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'connected_model_unavailable',
    message: /connected_model_unavailable/,
    get text() {
      return interfaceCopy(
        '模型服务未能完成回复，未返回具体错误。请重新发送，或选择其他可用模型；若仍失败，请联系支持人员检查模型调用日志。'
      );
    }
  },
  {
    code: 'connected_model_request_too_large',
    message: /connected_model_request_too_large/,
    get text() {
      return interfaceCopy(
        '当前消息与工具说明超出了企业服务的接收限额，请减少附件或工具后重新发送。'
      );
    }
  },
  {
    code: 'connected_model_media_unsupported',
    message: /connected_model_media_unsupported/,
    get text() {
      return interfaceCopy('此企业连接暂不支持媒体附件，请使用文字或选择支持附件的模型。');
    }
  },
  {
    code: '企业模型暂时无法响应，请稍后重试。',
    message: /^企业模型暂时无法响应/,
    get text() {
      return interfaceCopy(
        '模型服务未能完成回复，未返回具体错误。请重新发送，或选择其他可用模型；若仍失败，请联系支持人员检查模型调用日志。'
      );
    }
  },
  {
    code: 'provider_timeout',
    message: /model provider timed out after \d+ms/,
    get text() {
      return interfaceCopy('模型响应超时，请重新发送。');
    }
  },
  {
    code: 'provider_empty_completion',
    message: /model provider finished without an answer or tool call/,
    get text() {
      return interfaceCopy('模型没有返回回复或工具调用。请重新发送，或换一个模型。');
    }
  },
  {
    code: 'provider_invalid_response',
    message: /model provider response carried no message/,
    get text() {
      return interfaceCopy(
        '模型返回的内容无法解析为有效回复或工具调用。请重新发送，或换一个模型。'
      );
    }
  },
  {
    code: 'provider_stream_interrupted',
    message: /model provider stream ended before the completion finished/,
    get text() {
      return interfaceCopy('模型的输出在完成前中断。请重新发送。');
    }
  },
  {
    code: 'provider_truncated',
    message: /model provider truncated the completion/,
    get text() {
      return interfaceCopy('模型输出达到长度上限，回复不完整。');
    }
  },
  {
    code: 'provider_refused',
    message: /model provider refused the completion/,
    get text() {
      return interfaceCopy('模型拒绝了这次请求。');
    }
  }
];

function providerFailure(payload: ItemPayload) {
  const code = payload.failure?.code;
  const message = payload.failure?.message ?? '';
  return PROVIDER_FAILURES.find(
    (failure) =>
      failure.code === code ||
      failure.message.test(message) ||
      // Older native settlements incorrectly stored the error message as code.
      failure.message.test(code ?? '') ||
      message === failure.code
  );
}

function failureText(payload: ItemPayload, enterpriseProvided?: boolean): string {
  const message = payload.failure?.message ?? '';
  const known = providerFailure(payload);
  if (known?.code === 'provider_authentication_failed' && enterpriseProvided !== undefined)
    return enterpriseProvided
      ? interfaceCopy(
          '企业提供的模型认证失败，未能生成回复。请联系管理员检查模型服务凭据，或在输入框选择其他可用模型后重新发送。'
        )
      : interfaceCopy(
          '模型服务认证失败，未能生成回复。请检查该模型服务的 API Key，或在输入框选择其他可用模型后重新发送。'
        );
  return (
    known?.text ??
    ((message !== 'Execution ended without a successful receipt' && message) ||
      interfaceCopy(
        '本次执行未完成，记录中没有具体失败原因。请联系支持人员检查调用日志后再决定是否重试。'
      ))
  );
}

function FailureMessage({
  item,
  items
}: {
  item: SessionItemView;
  items: readonly SessionItemView[];
}): JSX.Element {
  useInterfaceLanguage();
  const [copyFailed, setCopyFailed] = useState(false);
  const payload = payloadOf(item);
  // Use only this run's model binding, never the current selector or the
  // person's enterprise membership. History keeps its original resource owner.
  const modelCall = payload.runId
    ? items.findLast(
        (candidate) =>
          candidate.kind === 'call' &&
          payloadOf(candidate).runId === payload.runId &&
          presentCall(candidate.payload).identity === 'model.generate'
      )
    : undefined;
  const enterpriseProvided = modelCall ? payloadOf(modelCall).enterpriseProvided : undefined;
  const text = failureText(payload, enterpriseProvided);
  const code = providerFailure(payload)?.code ?? payload.failure?.code;
  const authenticationFailed = code === 'provider_authentication_failed';
  const title = authenticationFailed
    ? interfaceCopy('模型服务认证失败')
    : interfaceCopy('这次回复未完成');
  const description = authenticationFailed
    ? enterpriseProvided === true
      ? interfaceCopy('企业模型的服务凭据需要检查，请联系管理员处理。')
      : enterpriseProvided === false
        ? interfaceCopy('请检查这个模型配置的 API Key 是否有效。')
        : interfaceCopy('请检查模型服务凭据；企业提供的模型请联系管理员处理。')
    : text;
  const diagnostic = [
    interfaceCopy('错误标识：{{v0}}', {
      v0: code && /^[a-zA-Z0-9_.:-]{1,100}$/.test(code) ? code : interfaceCopy('未记录')
    }),
    ...(payload.runId ? [interfaceCopy('运行 ID：{{v0}}', { v0: payload.runId })] : [])
  ].join('\n');
  return (
    <div className="sess-failure">
      <div role="status" className="sess-failure-content">
        <div className="sess-failure-heading">
          <CircleAlert size={16} strokeWidth={1.7} aria-hidden />
          <span>{title}</span>
        </div>
        <p className="sess-failure-description">{description}</p>
        {authenticationFailed ? (
          <p className="sess-failure-hint">{interfaceCopy('你也可以在下方换个模型，重新发送。')}</p>
        ) : null}
      </div>
      <CopyTextButton
        className="sess-failure-copy"
        value={`${text}\n${diagnostic}`}
        onCopied={() => setCopyFailed(false)}
        onCopyError={() => setCopyFailed(true)}
      >
        {copyFailed ? interfaceCopy('复制失败，再试一次') : interfaceCopy('复制问题信息')}
      </CopyTextButton>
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
  if (payload.origin === 'goal-continuation')
    return (
      <p className="sess-notice-item" data-kind="goal-continuation">
        {payload.rejected ? interfaceCopy('目标续行未执行') : interfaceCopy('目标自动续行')}
      </p>
    );
  return (
    <div className="sess-message" data-role="user" data-item-id={item ? item.itemId : undefined}>
      <span className="sess-message-role">
        <User size={12} aria-hidden /> {interfaceCopy(' 我')}
      </span>
      <div className="sess-message-bubble">
        {text ??
          (item ? messageTextOf(item) : undefined) ??
          interfaceCopy('输入 #{{v0}}', { v0: payload.inputSeq ?? '—' })}
      </div>
      {Array.isArray(payload.attachmentVersionIds) && payload.attachmentVersionIds.length ? (
        <div className="sess-attachments" aria-label={interfaceCopy('消息附件')}>
          {payload.attachmentVersionIds
            .filter((id) => typeof id === 'string')
            .map((id) => (
              <SessionAttachment key={id} attachmentId={id} />
            ))}
        </div>
      ) : null}
      {payload.rejected ? (
        <span className="sess-item-flag" role="note">
          {payload.reason === 'steer_not_supported'
            ? interfaceCopy('当前执行流程无法在运行中接收补充。请将这条消息排入下一轮。')
            : interfaceCopy('该输入未被接纳')}
        </span>
      ) : null}
      {actions}
    </div>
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

function AgentHeading({
  profile
}: { profile?: { name: string; avatarUrl?: string } } = {}): JSX.Element {
  useInterfaceLanguage();
  const { profile: branding } = useBranding();
  return (
    <div className="sess-turn-head">
      <img
        className="sess-turn-mark"
        src={profile?.avatarUrl || resolveBrandingAsset(branding, 'logo_mark')}
        alt=""
      />
      <span className="sess-turn-name">{profile?.name || 'KeeCo'}</span>
    </div>
  );
}

function AgentMessageItem({
  item,
  text: savedText,
  preview,
  previewReasoning,
  phase,
  actions
}: {
  item?: SessionItemView;
  text?: string;
  preview?: string;
  previewReasoning?: string;
  phase?: ReturnType<typeof previewPhase>;
  actions?: ReactNode;
}): JSX.Element {
  useInterfaceLanguage();
  const payload = item ? payloadOf(item) : {};
  const text = savedText ?? preview ?? payload.text ?? payload.summary;
  const streaming =
    (preview !== undefined && phase === 'streaming') ||
    (!!payload.externalActivity && payload.status === 'running');
  const thinking = streaming && !String(text ?? '').trim();
  // An automatic expansion belongs only to the current thinking phase.
  // A manual choice after it ends survives message settlement and rerenders.
  const [reasoningChoice, setReasoningChoice] = useState<{ thinking: boolean; open: boolean }>();
  const reasoningOpen = reasoningChoice?.thinking === thinking ? reasoningChoice.open : thinking;
  if (payload.origin === 'goal-continuation')
    return (
      <p className="sess-notice-item" data-kind="goal-continuation">
        {payload.rejected ? interfaceCopy('目标续行未执行') : interfaceCopy('目标自动续行')}
      </p>
    );
  const reasoning = previewReasoning ?? payload.reasoning;
  if (payload.externalActivity && !String(text ?? '').trim() && !String(reasoning ?? '').trim())
    return <></>;
  return (
    <div className="sess-message" data-role="agent" data-item-id={item ? item.itemId : undefined}>
      {reasoning ? (
        <Disclosure
          className="sess-reasoning"
          open={reasoningOpen}
          onToggle={(event) => setReasoningChoice({ thinking, open: event.currentTarget.open })}
        >
          <Disclosure.Summary>
            <Lightbulb size={14} aria-hidden />
            <span>{interfaceCopy('思考过程')}</span>
          </Disclosure.Summary>
          <SessionMessageText text={reasoning} streaming={streaming} />
        </Disclosure>
      ) : null}
      <div className="sess-message-bubble">
        {text ? (
          <SessionMessageText text={text} streaming={streaming} />
        ) : reasoning ? null : preview !== undefined ? (
          interfaceCopy('正在同步回复…')
        ) : payload.status === 'failed' ? (
          failureText(payload)
        ) : payload.status === 'canceled' ? (
          interfaceCopy('已停止。')
        ) : (
          interfaceCopy('本轮没有文本回复。')
        )}
      </div>
      {payload.externalActivity && payload.status === 'unknown' ? (
        <span className="sess-item-flag" role="note">
          {interfaceCopy('结果待核对，以上为已保存的部分内容。')}
        </span>
      ) : null}
      {payload.externalActivity && payload.interrupted && payload.status !== 'unknown' ? (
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
      {preview !== undefined && phase !== 'streaming' ? (
        <span className="sess-item-flag" role="note">
          {phase === 'recovering'
            ? interfaceCopy('流式片段不完整，完成后将同步已保存的回复。')
            : phase === 'uncertain'
              ? interfaceCopy('结果待核对，以上为未确认内容。')
              : phase === 'interrupted'
                ? interfaceCopy('输出已中断，以上为未确认内容。')
                : phase === 'offline'
                  ? interfaceCopy('连接已断开，重新连接后核对内容。')
                  : interfaceCopy('正在读取已保存的回复。')}
        </span>
      ) : null}
      {payload.interrupted ? (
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

const PLAN_STATUS: Record<string, string> = {
  get completed() {
    return interfaceCopy('已完成');
  },
  get in_progress() {
    return interfaceCopy('进行中');
  }
};

/** `live`: the plan of the running turn, kept above its status line. */
function PlanItem({ item, live }: { item: SessionItemView; live?: boolean }): JSX.Element {
  useInterfaceLanguage();
  const payload = payloadOf(item);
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
            {interfaceCopy(' 在“会话操作 → 目标与续行”中重试。')}
          </p>
        ) : null}
      </section>
    );
  const steps = payload.steps ?? [];
  const done = steps.filter((step) => step.status === 'completed').length;
  const objective = payload.text ?? payload.objective ?? payload.summary;
  return (
    <section
      className="sess-plan"
      data-status={payload.status ?? 'active'}
      data-live={live || undefined}
      aria-label={interfaceCopy('计划')}
    >
      <div className="sess-plan-head">
        <ListChecks size={15} aria-hidden />
        <strong>{interfaceCopy('计划')}</strong>
        {steps.length ? (
          <span className="sess-plan-progress">
            {done}/{steps.length}
          </span>
        ) : null}
      </div>
      {steps.length ? (
        <div className="sess-plan-bar" aria-hidden>
          <span style={{ transform: `scaleX(${done / steps.length})` }} />
        </div>
      ) : null}
      {objective ? <p className="sess-plan-objective">{objective}</p> : null}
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
      {steps.length ? (
        <ol className="sess-plan-steps">
          {steps.map((step, index) => (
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

/** One author and one ordered process per turn, followed by its final answer. */
function AgentTurn({
  turn,
  renderEntry,
  state,
  items,
  actions,
  profile,
  latest,
  background = false,
  compact = false
}: {
  compact?: boolean;
  background?: boolean;
  profile?: { name: string; avatarUrl?: string };
  turn: TurnEntry;
  renderEntry: (entry: TimelineEntry) => JSX.Element | null;
  state: SessionViewState;
  items: readonly SessionItemView[];
  actions?: ReactNode;
  latest?: boolean;
}): JSX.Element {
  useInterfaceLanguage();
  const answer = turn.answer ? renderEntry(turn.answer) : null;
  const renderStep = (entry: TimelineEntry) =>
    entry.kind === 'item' && entry.item.kind === 'plan' ? (
      <PlanItem key={entry.item.itemId} item={entry.item} live={entry === turn.plan} />
    ) : (
      renderEntry(entry)
    );
  const lastToolCall = turn.process?.entries
    .filter(
      (entry) =>
        entry.kind === 'item' &&
        entry.item.kind === 'call' &&
        presentCall(entry.item.payload).category !== 'model'
    )
    .at(-1);
  const needsRecovery =
    lastToolCall?.kind === 'item' &&
    ['failed', 'unknown'].includes(presentCall(lastToolCall.item.payload).status);
  const body =
    !!turn.process ||
    turn.inline.length > 0 ||
    !!answer ||
    turn.surfaces.length > 0 ||
    turn.files.length > 0 ||
    !!turn.plan ||
    turn.notices.length > 0;
  if (!body && !turn.running) return <>{turn.notices.map(renderEntry)}</>;
  return (
    <article
      className="sess-turn"
      aria-label={interfaceCopy('{{v0}} 的回复', { v0: profile?.name || 'KeeCo' })}
      data-running={turn.running || undefined}
      data-latest={latest || undefined}
    >
      {!compact && <AgentHeading profile={profile} />}
      {compact && !turn.process?.attention ? (
        <>
          {turn.process?.outcome === 'failed' || needsRecovery ? (
            <p role="status">{interfaceCopy('调用未完成，请查看完整记录处理')}</p>
          ) : null}
          <QuestionResultSequence
            entries={turn.process?.entries ?? turn.inline}
            renderEntry={(entry) => {
              if (entry.kind !== 'item') return [];
              if (entry.item.kind === 'question') return renderEntry(entry);
              return callFamily([entry.item], items)
                .filter((item) => item.kind === 'call' && approvalResultStatus(item.payload))
                .map((item) => <ApprovalResult key={item.itemId} item={item} items={items} />);
            }}
          />
          {answer}
        </>
      ) : (
        <ProcessDisclosure
          process={turn.process}
          inline={turn.inline}
          answer={turn.answer}
          items={items}
          renderEntry={renderStep}
          background={background}
        />
      )}
      {turn.surfaces.map(renderEntry)}
      {turn.files.length ? (
        <div className="sess-turn-files" aria-label={interfaceCopy('本轮文件')}>
          {turn.files.map(renderEntry)}
        </div>
      ) : null}
      {turn.running && !(compact && needsRecovery) ? (
        <TurnLiveStatus
          compact={compact}
          live={turn.live ?? { kind: 'thinking' }}
          startedAt={turn.startedAt}
          runIds={turn.runIds}
          state={state}
          items={items}
        />
      ) : null}
      {turn.notices.map(renderEntry)}
      {turn.running ? null : actions}
    </article>
  );
}

export default function SessionTimeline({
  presentation = 'full',
  backgroundRunIds = [],
  state,
  agentProfile,
  supplementalEntries = [],
  draft,
  sessionKey = state.session?.id ?? 'new',
  bottomRequest = 0,
  inheritedMessages = [],
  showForkOrigin = true,
  hasOlder = false,
  loadingOlder = false,
  onLoadOlder,
  onSurfaceApplied,
  onOpenArtifact,
  onBranch,
  branching,
  onRestore,
  restoring,
  restoreDisabled,
  onOpenSession,
  children
}: SessionTimelineProps): JSX.Element {
  const remoteSession = useRemoteSession();
  const interfaceLanguage = useInterfaceLanguage();
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);
  const programmaticTop = useRef<number | undefined>(undefined);
  const previousSessionKey = useRef(sessionKey);
  const setFollowing = (following: boolean) => {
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
  };
  const followBottom = () => {
    const node = scrollRef.current;
    if (node && pinnedRef.current) moveTo(node.scrollHeight);
  };
  const [newContent, setNewContent] = useState(false);
  const olderRequest = useRef(false);
  const readingPosition = useRef<{
    anchor?: HTMLElement;
    offset: number;
    height: number;
    top: number;
  }>(undefined);
  const rememberPosition = () => {
    const node = scrollRef.current;
    if (!node) return;
    const rootTop = node.getBoundingClientRect().top;
    const anchor = Array.from(node.querySelectorAll<HTMLElement>('[data-timeline-anchor]')).find(
      (element) => element.getBoundingClientRect().bottom > rootTop
    );
    readingPosition.current = {
      anchor,
      offset: anchor ? anchor.getBoundingClientRect().top - rootTop : 0,
      height: node.scrollHeight,
      top: node.scrollTop
    };
  };
  const previousContent = useRef<{
    items: SessionItemView[];
    previews: Record<string, string>;
    ready: boolean;
    inheritedCount: number;
  }>(undefined);
  const followThreshold = 96;
  const historyThreshold = 240;

  const items = useMemo(() => orderedItems(state), [state]);
  const entries = useMemo(() => presentationEntries(state), [state]);
  const parallel = useMemo(() => parallelDelegations(items), [items]);
  const previewTargets = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(state.previews).map(([id, preview]) => [
          id,
          { text: previewText(state, id), epoch: preview.streamEpoch }
        ])
      ),
    [state.previews]
  );
  const visiblePreviews = useStreamReveal(previewTargets);
  const contentSignature = JSON.stringify([
    inheritedMessages.length,
    items.length,
    items.map((item) => [item.itemId, item.revision]),
    Object.values(visiblePreviews).map((preview) => [preview.epoch, preview.text.length]),
    Object.keys(state.previews).map((id) => previewText(state, id, 'reasoning').length),
    Object.keys(state.previews).map((id) => previewText(state, id, 'tool').length),
    state.inputs.length
  ]);
  // Incoming data, not reveal animation, scrolling, or an expanded disclosure.
  const receivedPreviews = useMemo(
    () =>
      Object.fromEntries<string>([
        ...Object.keys(state.previews).flatMap((id) =>
          (['text', 'reasoning', 'tool'] as const).map((kind): [string, string] => [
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
      olderRequest.current = false;
    }
    readingPosition.current = undefined;
    setFollowing(true);
    setNewContent(false);
    followBottom();
  }, [sessionKey, bottomRequest]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const onUserScroll = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      const atHistoryTop = hasOlder && node.scrollTop <= historyThreshold;
      const pinnedNow = distance <= followThreshold && !atHistoryTop;
      setFollowing(pinnedNow);
      if (pinnedNow) setNewContent(false);
      rememberPosition();
      if (atHistoryTop && !loadingOlder && !olderRequest.current && onLoadOlder) {
        olderRequest.current = true;
        void onLoadOlder().finally(() => {
          if (previousSessionKey.current === sessionKey) olderRequest.current = false;
        });
      }
    };
    const onScroll = () => {
      const expected = programmaticTop.current;
      programmaticTop.current = undefined;
      if (expected !== undefined && Math.abs(node.scrollTop - expected) <= 1) {
        rememberPosition();
        return;
      }
      onUserScroll();
    };
    const onWheel = (event: WheelEvent) => {
      // At the top, another upward trackpad gesture may not change scrollTop
      // and therefore emits no scroll event (including after a failed load).
      if (event.deltaY >= 0 || event.ctrlKey || node.scrollTop > historyThreshold) return;
      programmaticTop.current = undefined;
      onUserScroll();
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    node.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      node.removeEventListener('scroll', onScroll);
      node.removeEventListener('wheel', onWheel);
    };
  }, [hasOlder, loadingOlder, onLoadOlder, sessionKey]);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const previous = previousContent.current;
    const position = readingPosition.current;
    const firstKnownIndex = previous?.items.length
      ? items.findIndex((item) => item.itemId === previous.items[0].itemId)
      : -1;
    if (
      (firstKnownIndex > 0 || inheritedMessages.length > (previous?.inheritedCount ?? 0)) &&
      position &&
      !pinnedRef.current
    ) {
      // Use the existing round's position: a reply may also grow at the bottom
      // while history loads, and the browser may already have anchored the scroll.
      moveTo(
        position.anchor?.isConnected
          ? node.scrollTop +
              position.anchor.getBoundingClientRect().top -
              node.getBoundingClientRect().top -
              position.offset
          : position.top + node.scrollHeight - position.height
      );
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
      previews: receivedPreviews,
      ready: state.status === 'ready',
      inheritedCount: inheritedMessages.length
    };
  }, [items, receivedPreviews, state.status, state.previews, pinned, inheritedMessages]);

  useLayoutEffect(() => {
    followBottom();
  }, [contentSignature]);

  // File names/previews can resolve after the timeline item itself. Preserve
  // bottom-follow for that layout change without moving a reader who scrolled up.
  useEffect(() => {
    if (!contentRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(followBottom);
    observer.observe(contentRef.current);
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, []);

  const streamingItemIds = Object.keys(state.previews);
  const lastEntry = entries.at(-1);
  // Between sending and the first visible step, the reply still has an author.
  const awaitingReply =
    state.liveRun != null &&
    lastEntry?.kind === 'item' &&
    lastEntry.item.kind === 'user_message' &&
    !entries.some((entry) => entry.kind === 'turn' && entry.running);
  const awaitingSince = lastEntry?.kind === 'item' ? timeOf(lastEntry.item) : undefined;
  const latestTurnKey = entries.findLast((entry): entry is TurnEntry => entry.kind === 'turn')?.key;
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
  const navigationEntries = useMemo(() => {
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
    const result: SessionNavigationEntry[] = draft
      ? []
      : inheritedRounds.map((round) => ({
          key: round.key,
          question: round.head?.text || interfaceCopy('历史回复'),
          answer: round.replies.map((reply) => reply.text).join('\n')
        }));
    for (const round of rounds) {
      const answer = round.entries
        .flatMap((entry) => {
          if (entry.kind === 'turn') return textOf(entry.answer);
          if (entry.kind === 'preview' || entry.item.kind === 'agent_message') return textOf(entry);
          return [];
        })
        .filter(Boolean)
        .join('\n');
      if (!round.head && !answer) continue;
      result.push({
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
      });
    }
    return result;
  }, [draft, inheritedRounds, rounds, state, interfaceLanguage]);
  const questionKeys = JSON.stringify(
    [...inheritedRounds, ...rounds].filter((round) => round.head).map((round) => round.key)
  );
  useEffect(() => {
    setPinnedQuestion(undefined);
    const root = scrollRef.current;
    if (!root) return;
    const questions = Array.from(root.querySelectorAll<HTMLElement>('.sess-round-question'));
    const update = () => {
      const viewport = root.getBoundingClientRect();
      let previous: HTMLElement | undefined;
      for (const question of questions) {
        const rect = question.getBoundingClientRect();
        if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
          setPinnedQuestion(undefined);
          return;
        }
        if (rect.height > 0 && rect.bottom <= viewport.top) previous = question;
      }
      setPinnedQuestion(previous?.closest<HTMLElement>('.sess-round')?.dataset.timelineAnchor);
    };
    // Read every question together, including on scroll: a large scroll jump can
    // move a question from below to above without changing its intersection ratio.
    update();
    root.addEventListener('scroll', update, { passive: true });
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(update, { root, threshold: 0 });
    questions.forEach((node) => observer?.observe(node));
    return () => {
      root.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [questionKeys, sessionKey]);

  const branchButton = (from: BranchFrom, label: string, hint: string) => {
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
  };
  const restoreButton = (item: SessionItemView): ReactNode => {
    const payload = payloadOf(item);
    const text = messageTextOf(item);
    const inputSeq = payload.inputSeq;
    if (!text || payload.rejected || !onRestore || draft || typeof inputSeq !== 'number')
      return null;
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
  };
  const userActions = (item: SessionItemView): ReactNode => {
    if (presentation === 'assistant') return null;
    const payload = payloadOf(item);
    const text = messageTextOf(item);
    if (!text || payload.rejected || payload.origin === 'goal-continuation') return null;
    return (
      <div className="sess-message-actions" role="group" aria-label={interfaceCopy('消息操作')}>
        <CopyButton text={text} label={interfaceCopy('复制消息')} />
        {restoreButton(item)}
      </div>
    );
  };
  const turnActions = (turn: TurnEntry): ReactNode => {
    if (presentation === 'assistant') return null;
    const answer = turn.answer?.kind === 'item' ? payloadOf(turn.answer.item) : undefined;
    const text = answer?.text ?? answer?.summary;
    const { modelName, modelOrigin, enterpriseProvided } = turnRuntimeInfo(
      items,
      turn.runIds ?? []
    );
    const hasUsage = modelName !== undefined;
    if (!text && !hasUsage) return null;
    const canBranch = !!text && !!onBranch && !draft && turn.inputSeq !== undefined;
    return (
      <div className="sess-turn-actions" role="group" aria-label={interfaceCopy('回复操作')}>
        {text ? <CopyButton text={text} label={interfaceCopy('复制回复')} /> : null}
        {!remoteSession && text && !draft && turn.answer?.kind === 'item' ? (
          <ReplyFeedback
            key={`${turn.answer.item.sessionId}:${turn.answer.item.itemId}`}
            sessionId={turn.answer.item.sessionId}
            itemId={turn.answer.item.itemId}
            completedRunId={completedReplyRun(state, turn.answer.item)}
          />
        ) : null}
        {canBranch
          ? branchButton(
              { inputSeq: turn.throughInputSeq ?? turn.inputSeq!, placement: 'after' },
              interfaceCopy('从这里分支'),
              interfaceCopy('新建会话，带上到这条回复为止的对话继续')
            )
          : null}
        {hasUsage ? (
          <span className="sess-turn-usage" aria-label={interfaceCopy('所用模型')}>
            <ModelOriginMark origin={modelOrigin} enterpriseProvided={enterpriseProvided} />
            <span className="sess-live-model">{modelName ?? '—'}</span>
          </span>
        ) : null}
      </div>
    );
  };

  const renderEntry = (entry: PresentationEntry): JSX.Element | null => {
    if (entry.kind === 'turn')
      return (
        <AgentTurn
          key={entry.key}
          compact={presentation === 'assistant'}
          background={
            entry.background || backgroundRunIds.some((runId) => entry.runIds?.includes(runId))
          }
          profile={turnAgentProfile(entry, items) ?? agentProfile}
          turn={entry}
          renderEntry={renderEntry}
          state={state}
          items={items}
          actions={turnActions(entry)}
          latest={entry.key === latestTurnKey}
        />
      );
    if (entry.kind === 'preview' && state.previews[entry.itemId]?.tool)
      return <ToolDraftCard key={entry.itemId} state={state} itemId={entry.itemId} items={items} />;
    if (entry.kind === 'preview') {
      const fragment = visiblePreviews[entry.itemId]?.text;
      const reasoning = previewText(state, entry.itemId, 'reasoning');
      return fragment || reasoning || previewPhase(state, entry.itemId) === 'recovering' ? (
        <AgentMessageItem
          key={entry.itemId}
          preview={fragment ?? ''}
          previewReasoning={reasoning}
          phase={previewPhase(state, entry.itemId)}
        />
      ) : null;
    }
    const item = entry.item;
    const payload = payloadOf(item);
    if (
      payload.lastEventType === 'run.settled' &&
      ['failed', 'canceled', 'cancelled'].includes(payload.status ?? '')
    ) {
      if (payload.status === 'failed')
        return <FailureMessage key={item.itemId} item={item} items={items} />;
      return (
        <div key={item.itemId} className="sess-message-bubble" role="status">
          <SessionMessageText text={interfaceCopy('已停止。')} />
        </div>
      );
    }
    if (state.session?.forkOrigin && payloadOf(item).lastEventType === 'fork.created') return null;
    switch (item.kind) {
      case 'user_message':
        return <UserMessageItem key={item.itemId} item={item} actions={userActions(item)} />;
      case 'agent_message': {
        return <AgentMessageItem key={item.itemId} item={item} />;
      }
      case 'call':
        return (
          <RunTree
            key={item.itemId}
            item={item}
            children={items.filter(
              (child) => child.kind === 'call' && child.parentItemId === item.itemId
            )}
            descendants={items}
            parallel={parallel}
            onOpenArtifact={onOpenArtifact}
          />
        );
      case 'question': {
        const payload = payloadOf(item);
        const answered = payload.status === 'resolved' || payload.status === 'answered';
        const stopped =
          payload.blocking === 'run' &&
          payload.stopEpoch !== undefined &&
          state.session &&
          payload.stopEpoch < state.session.stopEpoch;
        // Open questions are answered in the card above the composer.
        if (!answered && !stopped) return null;
        return (
          <AskQuestionResult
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
      default:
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
          return payload.status === 'failed' || payload.status === 'canceled' ? (
            <div key={item.itemId} className="sess-message-bubble" role="status">
              <SessionMessageText
                text={
                  payload.status === 'canceled' ? interfaceCopy('已停止。') : failureText(payload)
                }
              />
            </div>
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
  };

  return (
    <div className="sess-timeline-frame" data-presentation={presentation}>
      {!draft && presentation === 'full' ? (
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
        tabIndex={-1}
        aria-label={interfaceCopy('会话时间线')}
        data-following={pinned || undefined}
      >
        {loadingOlder ? (
          <span className="sess-history-loading sess-muted" role="status">
            {interfaceCopy('正在加载历史消息…')}
          </span>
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
          <CollaborationActivity items={items} hasOlder={hasOlder} />
          {state.session?.nativeHistory?.state === 'unavailable' && (
            <p className="sess-muted" role="status">
              {interfaceCopy('历史暂未加载，请刷新重试。')}
            </p>
          )}
          {state.session?.nativeHistory?.truncated && (
            <p className="sess-muted" role="status">
              {interfaceCopy('当前显示部分历史。')}
            </p>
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
          {!draft && ['idle', 'loading'].includes(state.status) && !items.length ? (
            <p className="sess-muted" role="status">
              {interfaceCopy('正在读取会话记录…')}
            </p>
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
                  {round.replies.map((message) => (
                    <article className="sess-turn" key={message.index}>
                      <AgentHeading profile={agentProfile} />
                      <AgentMessageItem text={message.text} />
                      <div className="sess-turn-actions">
                        <CopyButton text={message.text} label={interfaceCopy('复制回复')} />
                      </div>
                    </article>
                  ))}
                </TimelineRound>
              ))
            : null}
          {state.session?.forkOrigin && showForkOrigin && !draft ? (
            <ForkOrigin origin={state.session.forkOrigin} onOpenSession={onOpenSession} />
          ) : null}
          {[
            ...(presentation === 'assistant' ? rounds.slice(-1) : rounds).map((round) => ({
              key: round.key,
              at: String(
                (round.head?.payload as { timelineAt?: string } | undefined)?.timelineAt ??
                  (round.entries[0]?.kind === 'item'
                    ? (round.entries[0].item.payload as { timelineAt?: string })?.timelineAt
                    : round.entries[0]?.kind === 'turn' && round.entries[0].startedAt !== undefined
                      ? new Date(round.entries[0].startedAt).toISOString()
                      : undefined) ??
                  state.session?.createdAt ??
                  ''
              ),
              node: (
                <TimelineRound
                  key={round.key}
                  anchor={round.key}
                  showPin={pinnedQuestion === round.key}
                  head={
                    round.head
                      ? {
                          item: round.head,
                          actions: userActions(round.head),
                          undo: restoreButton(round.head)
                        }
                      : undefined
                  }
                >
                  <QuestionResultSequence entries={round.entries} renderEntry={renderEntry} />
                  {awaitingReply && round.key === rounds.at(-1)?.key ? (
                    <AgentTurn
                      compact={presentation === 'assistant'}
                      turn={{
                        kind: 'turn',
                        key: 'awaiting',
                        ...(state.session?.mainRunId ? { runIds: [state.session.mainRunId] } : {}),
                        inline: [],
                        surfaces: [],
                        files: [],
                        notices: [],
                        running: true,
                        live: { kind: 'thinking' },
                        ...(awaitingSince !== undefined ? { startedAt: awaitingSince } : {})
                      }}
                      renderEntry={renderEntry}
                      state={state}
                      items={items}
                    />
                  ) : null}
                </TimelineRound>
              )
            })),
            ...supplementalEntries
          ]
            .sort((a, b) => (supplementalEntries.length ? a.at.localeCompare(b.at) : 0))
            .map((entry) => (
              <Fragment key={entry.key}>{entry.node}</Fragment>
            ))}

          {children}
        </div>
        {!pinned ? (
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
        ) : null}
      </div>
    </div>
  );
}
