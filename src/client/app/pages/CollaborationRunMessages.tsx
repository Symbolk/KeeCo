import {
  AtSign,
  ChevronRight,
  CircleAlert,
  Copy,
  LoaderCircle,
  ThumbsDown,
  ThumbsUp
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { CollaborationRunStepView, CollaborationRunView } from '@tlaic/shared/api';
import {
  AgentMessageContent,
  messageContainsAskHumanHelp,
  parseAskHumanHelpReply,
  stripSuggestions
} from '@tlaic/shared/agent';
import { ComposerTaggedContent, extractComposerTaggedPrompt } from '@tlaic/shared/ui';
import type { ComposerMessageReference } from './agentComposerContext';
import {
  collaborationMessageTimeline,
  hasCollaborationMessageTimeline,
  type CollaborationInteractionItem,
  type CollaborationTimelineMessage
} from './collaborationMessageTimeline';
import { collaborationPrimaryItems } from './collaborationPrimaryProjection';
import { CollaborationInteractionMessage } from './CollaborationInteractionMessage';
import { CollaborationMessageTime as MessageTime } from './CollaborationMessageTime';
import { COLLABORATION_HOST_NAME as HOST_NAME } from './collaborationHost';
import { CollaborationExecutionFeedback } from './CollaborationExecutionFeedback';
import {
  collaborationResultText as resultText,
  collaborationTaskReplies
} from './collaborationTaskDelivery';
import './CollaborationRunMessages.css';
import { useCollaborationTypewriter } from './useCollaborationTypewriter';
import { CollaborationInlineProcess } from './CollaborationInlineProcess';
import { buildCollaborationProcessStream } from './collaborationInvocationGroups';
import { assistantVisibleText } from './assistantVisibleText';
import {
  CollaborationEventWaitNotice,
  CollaborationEventWaitTrace,
  collaborationRunIsWaitingForEvent
} from './CollaborationEventWait';

type Deltas = CollaborationRunStepView['outputDeltas'];

function deltaText(
  deltas: Deltas,
  kind: 'answer' | 'reasoning' | 'message',
  turn?: number
): string {
  const text = [...(deltas ?? [])]
    .filter((delta) => delta.kind === kind && (turn === undefined || delta.turn === turn))
    .sort((a, b) => a.turn - b.turn || a.sequence - b.sequence)
    .map((delta) => delta.text)
    .join('');
  // Provider reasoning protocols occasionally leave an orphan marker in a
  // streamed delta. It is transport metadata, never user-facing content.
  return kind === 'reasoning' ? text : assistantVisibleText(text);
}

function contiguousProcessFamily(
  message: CollaborationTimelineMessage
): 'tools' | 'reasoning' | null {
  if (
    message.kind !== 'assistant' ||
    message.statusOnly ||
    message.result ||
    message.content?.trim() ||
    message.deltas.some((delta) => delta.kind === 'message')
  )
    return null;
  if (message.invocations.length && !message.deltas.length) return 'tools';
  if (
    !message.invocations.length &&
    message.deltas.length &&
    message.deltas.every((delta) => delta.kind === 'reasoning')
  )
    return 'reasoning';
  return null;
}

function mergeContiguousProcessMessages(
  timeline: CollaborationTimelineMessage[]
): CollaborationTimelineMessage[] {
  const merged: CollaborationTimelineMessage[] = [];
  for (const message of timeline) {
    const previous = merged.at(-1);
    const family = contiguousProcessFamily(message);
    const previousEnd =
      previous?.kind === 'assistant' && !previous.result && !previous.statusOnly
        ? buildCollaborationProcessStream(previous.deltas, previous.invocations).at(-1)
        : undefined;
    const continuesFamily =
      (previous !== undefined && contiguousProcessFamily(previous) === family) ||
      (family === 'tools' && (previousEnd?.kind === 'call' || previousEnd?.kind === 'plugin'));
    if (
      family &&
      previous?.kind === 'assistant' &&
      message.kind === 'assistant' &&
      previous.stepId === message.stepId &&
      continuesFamily
    ) {
      merged[merged.length - 1] = {
        ...previous,
        deltas: [
          ...previous.deltas,
          ...message.deltas.map((delta, index) =>
            family === 'reasoning' && index === 0 ? { ...delta, text: `\n${delta.text}` } : delta
          )
        ],
        invocations: [...previous.invocations, ...message.invocations]
      };
    } else merged.push(message);
  }
  return merged;
}

function stepReply(step: CollaborationRunStepView): string {
  return assistantVisibleText(resultText(step.output)) || deltaText(step.outputDeltas, 'answer');
}

function failedAgentStep(run?: CollaborationRunView): CollaborationRunStepView | undefined {
  // A failed agent owns any exact answer it produced. Do not re-attribute the
  // run-level result to the Host when the terminal state belongs to that step.
  return run?.status === 'failed'
    ? run.steps.findLast((step) => step.status === 'failed')
    : undefined;
}

function hostReply(run: CollaborationRunView): string {
  if (failedAgentStep(run)) return '';
  // Planner answer deltas can contain the private delegation envelope. Only
  // the published run result is the task delivery, including a result that the
  // host accepted verbatim from a delegate. Delegate output remains process.
  return assistantVisibleText(resultText(run.result));
}

/** A model reply is not proof that an Office operation actually ran. */
export function officeResultEvidenceWarning(
  run: CollaborationRunView,
  answer: string
): string | null {
  const evidence = run.officeEvidence;
  if (!evidence || evidence.truncated || !['succeeded', 'partial'].includes(run.status))
    return null;
  const documentIds = [...answer.matchAll(/\boffice-[0-9a-f]{40}\b/gu)].map((match) => match[0]);
  const documented = new Set(evidence.receipts.map((receipt) => receipt.documentId));
  if (documentIds.some((id) => !documented.has(id))) {
    return '回复中有文档 ID，但本轮没有与它对应的 Office 插件回执。请以调用轨迹和实际文档为准。';
  }
  const request = `${run.message || ''} ${run.goal.title || ''}`;
  const requestedWrite =
    /(文档|幻灯片|PPT|表格|代码文件|docx|pptx|xlsx|office)/iu.test(request) &&
    /(创建|新建|写入|写一|制作|生成|修改|编辑|保存|更新)/u.test(request);
  const claimedWrite =
    /(已|已经|成功|完成).{0,12}(创建|新建|写入|制作|生成|修改|编辑|保存|更新)|(?:创建|新建|写入|制作|生成|修改|编辑|保存|更新).{0,12}(成功|完成)/u.test(
      answer
    );
  const disclaimsWrite =
    /(未|没有|无).{0,16}(实际|真实)?(发起|调用|创建|写入|保存)|(?:错误|虚构|编造|不可信).{0,20}(创建|文档)/u.test(
      answer
    );
  if (
    requestedWrite &&
    claimedWrite &&
    !disclaimsWrite &&
    !evidence.receipts.some((receipt) => ['create', 'transact'].includes(receipt.operation))
  ) {
    return '回复声称完成了文档写入，但本轮没有成功的 Office 创建或修改回执。模型文字不能证明文档已经写入。';
  }
  return null;
}

// Guide chips are rendered from the fence in place; copied, referenced and
// searched text carries only the prose the model addressed to the user.
function collaborationRunReplyTexts(run: CollaborationRunView): string[] {
  return [hostReply(run), ...(run.steps ?? []).map(stepReply)]
    .map(stripSuggestions)
    .filter((text) => Boolean(text.trim()));
}

export function collaborationRunContainsAskHumanHelp(run: CollaborationRunView): boolean {
  return collaborationRunReplyTexts(run).some(messageContainsAskHumanHelp);
}

export function collaborationHostAnchor(runId: string): string {
  return `collaboration-assistant-${encodeURIComponent(runId)}`;
}

export function collaborationStepAnchor(runId: string, stepId: string): string {
  return `collaboration-step-${encodeURIComponent(runId)}-${encodeURIComponent(stepId)}`;
}

export function collaborationProcessAnchor(runId: string): string {
  return `collaboration-process-${encodeURIComponent(runId)}`;
}

export function collaborationRunUserInputAnchor(runId: string, inputId: string): string {
  return `collaboration-input-${encodeURIComponent(runId)}-${encodeURIComponent(inputId)}`;
}

export function collaborationInteractionAnchor(interactionId: string): string {
  return `collaboration-interaction-${encodeURIComponent(interactionId)}`;
}

// The page owns the controls inside each decision card. Keep its durable
// anchor so the composer's pending bar can jump back to the same request.

export function CollaborationRunMessages({
  run,
  selectedReferenceIds = [],
  onCopy,
  onToggleReference,
  onHumanHelpSubmit,
  onSuggestionSelect,

  contextLabel,
  history = false,
  continuation = false,
  hasContinuation = false,
  hideAskHumanHelp: hideHistoricalHumanHelp = false,
  statusContent,
  onOpenPlugins,
  renderInteraction,
  renderUserInputAttachments,
  renderMatterTags,
  onStopWaiting,
  stoppingWait,
  nestedAfter
}: {
  run?: CollaborationRunView;
  selectedReferenceIds?: string[];
  onCopy?: (content: string) => void | Promise<void>;
  onToggleReference?: (reference: ComposerMessageReference) => void;
  onHumanHelpSubmit?: (answer: string) => void;
  onSuggestionSelect?: (suggestion: string) => void;

  contextLabel?: string;
  history?: boolean;
  streaming?: boolean;
  continuation?: boolean;
  hasContinuation?: boolean;
  hideAskHumanHelp?: boolean;
  statusContent?: ReactNode;
  onOpenPlugins?: () => void;
  /**
   * The page owns the interactive controls inside each card. The transcript
   * only decides where in the body the card appears; without a renderer the
   * settled history still renders readonly.
   */
  renderInteraction?: (item: CollaborationInteractionItem) => ReactNode;
  renderUserInputAttachments?: (attachments: NonNullable<RunUserInput['attachments']>) => ReactNode;
  /** Optional per-message matter tags; the page owns assignment state. */
  renderMatterTags?: (messageId: string) => ReactNode;
  onStopWaiting?: (run: CollaborationRunView) => void | Promise<void>;
  stoppingWait?: boolean;
  nestedAfter?: ReactNode;
}) {
  const [replyFeedback, setReplyFeedback] = useState<Record<string, 'up' | 'down'>>({});
  const toggleReplyFeedback = (id: string, value: 'up' | 'down') => {
    setReplyFeedback((current) => {
      const next = { ...current };
      if (next[id] === value) delete next[id];
      else next[id] = value;
      return next;
    });
  };
  const steps = run?.steps ?? [];
  const hideAskHumanHelp = Boolean(
    hideHistoricalHumanHelp ||
    run?.inputRequests?.length ||
    run?.inputResults?.length ||
    run?.inputHistory?.length ||
    run?.userInputs?.some((input) => input.source === 'form')
  );
  const taskReplies = run ? collaborationTaskReplies(run) : [];
  const reply = taskReplies.map((item) => item.content).join('\n\n');
  const officeWarning = run ? officeResultEvidenceWarning(run, reply) : null;
  const officeWarningNotice = officeWarning ? (
    <div className="collaboration-office-evidence-warning" role="note" aria-label="Office 回执核验">
      <CircleAlert size={16} aria-hidden />
      <span>{officeWarning}</span>
    </div>
  ) : null;
  const primaryItems = run ? collaborationPrimaryItems(run) : [];
  const interactionItems = primaryItems.filter(
    (item): item is CollaborationInteractionItem => item.kind === 'interaction'
  );
  const hideSuggestions = history || !onSuggestionSelect;
  const taskReference = run ? collaborationAssistantReferences(run)[0] : undefined;
  const waitingForEvent = collaborationRunIsWaitingForEvent(run);
  const executing = !history && !waitingForEvent && run?.status === 'running';
  const workingSteps = executing ? steps.filter((step) => step.status === 'running') : [];
  const showHostStatus = Boolean(
    !history &&
    !waitingForEvent &&
    !reply &&
    !workingSteps.length &&
    run &&
    ['received', 'planning', 'running'].includes(run.status)
  );
  const visibleSteps = steps.filter(
    (step) =>
      step.status === 'running' ||
      step.status === 'failed' ||
      Boolean(stepReply(step)) ||
      Boolean(deltaText(step.outputDeltas, 'reasoning').trim()) ||
      interactionItems.some(
        (item) =>
          item.state === 'pending' &&
          ((item.request as { stepId?: string } | undefined)?.stepId === step.id ||
            item.history?.stepId === step.id)
      )
  );
  // Deliveries publish regardless of a continuation turn; only the final
  // action bar waits for the settled last turn.
  const hasDelivery = Boolean(reply);
  const hasTaskResult = Boolean(reply && !nestedAfter && !hasContinuation);
  // Once the outcome is published, the completed wait is execution history.
  // Its original receipt remains available through the reply's trace action.
  const completedWaitHasReply =
    run?.status === 'succeeded' && hasDelivery && run.eventWaits?.at(-1)?.state === 'satisfied';
  const lifecycleStatus =
    run && !completedWaitHasReply && (waitingForEvent || run.eventWaits?.length) ? (
      <CollaborationEventWaitNotice
        run={run}
        history={history}
        onStop={onStopWaiting}
        stopping={stoppingWait}
      />
    ) : run &&
      ['queued', 'cancelling', 'pausing', 'paused', 'cancelled', 'interrupted'].includes(
        run.status
      ) ? (
      <div className="collaboration-author-running" role="status">
        {run.presentation.label}
      </div>
    ) : null;
  const actions = (reference?: ComposerMessageReference) =>
    reference && (onCopy || onToggleReference) ? (
      <div className="agent-home-reply-actions" aria-label="回复操作">
        <button
          type="button"
          aria-label="赞同回复"
          aria-pressed={replyFeedback[reference.id] === 'up'}
          className={replyFeedback[reference.id] === 'up' ? 'is-selected' : undefined}
          onClick={() => toggleReplyFeedback(reference.id, 'up')}
        >
          <ThumbsUp size={15} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="不赞同回复"
          aria-pressed={replyFeedback[reference.id] === 'down'}
          className={replyFeedback[reference.id] === 'down' ? 'is-selected' : undefined}
          onClick={() => toggleReplyFeedback(reference.id, 'down')}
        >
          <ThumbsDown size={15} aria-hidden />
        </button>
        {onCopy ? (
          <button
            type="button"
            aria-label="复制回复"
            onClick={() => void onCopy(reference.content)}
          >
            <Copy size={15} aria-hidden />
          </button>
        ) : null}
        {onToggleReference ? (
          <button
            type="button"
            aria-label={selectedReferenceIds.includes(reference.id) ? '取消引用消息' : '引用消息'}
            aria-pressed={selectedReferenceIds.includes(reference.id)}
            onClick={() => onToggleReference(reference)}
          >
            <AtSign size={15} aria-hidden />
          </button>
        ) : null}
      </div>
    ) : null;
  if (!run && !statusContent && !nestedAfter && !interactionItems.length) return null;
  if (run && hasCollaborationMessageTimeline(run)) {
    // Startup is part of execution: until content arrives, show the author's
    // status rather than internal preparation stages or a second runtime feed.
    // Stage event gaps are not measured operation durations.
    const activeAuthors = !history
      ? [...(showHostStatus ? [''] : []), ...workingSteps.map((step) => step.id)]
      : [];
    const timeline = mergeContiguousProcessMessages(
      collaborationMessageTimeline(run, interactionItems, activeAuthors)
    );
    const lastResult = timeline.findLastIndex((item) => item.kind === 'assistant' && item.result);
    const authors = new Set<string>();
    return (
      <>
        {statusContent}
        {lifecycleStatus}
        <div id={collaborationProcessAnchor(run.runId)}>
          {completedWaitHasReply ? (
            <details>
              <summary>等待记录</summary>
              <CollaborationEventWaitTrace run={run} />
            </details>
          ) : null}
        </div>
        {workingSteps.length > 1 ? (
          <div className="collaboration-parallel-progress" role="group" aria-label="并行协作进展">
            <span className="collaboration-parallel-label">
              {workingSteps.length} 位智能体并行处理
            </span>
            {workingSteps.map((step) => (
              <button
                type="button"
                key={step.id}
                aria-label={`查看${step.agentName || '智能体'}的进展`}
                onClick={() =>
                  document
                    .getElementById(collaborationStepAnchor(run.runId, step.id))
                    ?.scrollIntoView({ block: 'center', behavior: 'auto' })
                }
              >
                <span aria-hidden className="collaboration-parallel-dot" />
                {step.agentName || '智能体'}
              </button>
            ))}
          </div>
        ) : null}
        {timeline.map((message, index) => {
          if (message.kind === 'user') {
            return (
              <RunUserInputMessage
                key={message.id}
                runId={run.runId}
                input={message.input}
                renderAttachments={renderUserInputAttachments}
                renderMatterTags={renderMatterTags}
                history={history}
              />
            );
          }
          if (message.kind === 'interaction') {
            // A human interaction is its own body item with a durable anchor;
            // it never rides inside an author's stream.
            return (
              <div
                key={message.id}
                className="collaboration-interaction-message-slot"
                id={collaborationInteractionAnchor(message.interaction.interactionId)}
                data-interaction-id={message.interaction.interactionId}
                data-interaction-state={message.interaction.state}
              >
                {renderInteraction ? (
                  renderInteraction(message.interaction)
                ) : (
                  <CollaborationInteractionMessage item={message.interaction} />
                )}
              </div>
            );
          }
          const step = steps.find((item) => item.id === message.stepId);
          const lastForAuthor = !timeline
            .slice(index + 1)
            .some((item) => item.kind === 'assistant' && item.stepId === message.stepId);
          const firstForAuthor = !authors.has(message.stepId);
          const firstAssistant = authors.size === 0;
          const previous = timeline[index - 1];
          const compactAuthor =
            previous?.kind === 'assistant' &&
            previous.stepId === message.stepId &&
            !previous.statusOnly;
          if (message.statusOnly) {
            authors.add(message.stepId);
            return (
              <AssistantStream
                key={message.id}
                history={history}
                continuation={continuation}
                id={anchorId(run, message.stepId)}
              >
                <AuthorRunningStatus name={step?.agentName || HOST_NAME} />
              </AssistantStream>
            );
          }
          const anchor = step
            ? collaborationStepAnchor(run.runId, step.id)
            : collaborationHostAnchor(run.runId);
          const active =
            !history &&
            lastForAuthor &&
            (step
              ? executing && step.status === 'running'
              : executing || run.status === 'planning');
          const published =
            hasDelivery && message.result
              ? message.content ||
                resultText(step ? step.output : run.result) ||
                taskReplies.find((item) => (item.stepId || '') === message.stepId)?.content
              : undefined;
          const publishedInStream = message.deltas.some(
            (delta) => delta.kind === 'message' && delta.text.trim() === published?.trim()
          );
          const content = assistantVisibleText(
            message.content || (publishedInStream ? published || '' : ''),
            active
          );
          // Published prose and recorded process share the author block.
          const prose = assistantVisibleText(
            message.deltas
              .filter((delta) => delta.kind === 'message')
              .map((delta) => delta.text)
              .join(''),
            active
          );
          // A settled reply may finish a streamed sentence and normalize its
          // comma/semicolon. Render that completed publication once; a distinct
          // earlier publication in the same bubble remains available as process.
          const publicationPrefix = (value: string) => value.trim().replace(/[,;，；]/gu, '，');
          const settledExtendsProse = Boolean(
            published &&
            content.trim() &&
            prose.trim() &&
            publicationPrefix(content).startsWith(publicationPrefix(prose))
          );
          const revisedPublishedProse = Boolean(
            published &&
            prose.trim() &&
            content.trim() &&
            prose.trim() !== content.trim() &&
            !settledExtendsProse
          );
          if (
            !prose.trim() &&
            !content.trim() &&
            !active &&
            !message.invocations.length &&
            !message.deltas.some((delta) => delta.kind === 'reasoning')
          )
            return null;
          authors.add(message.stepId);
          return (
            <AssistantStream
              key={message.id}
              history={history}
              continuation={continuation}
              contextLabel={firstAssistant ? contextLabel : undefined}
              id={firstForAuthor ? anchor : `${anchor}-${encodeURIComponent(message.id)}`}
              compactAuthor={compactAuthor}
              author={{
                name: step?.agentName || HOST_NAME,
                time: message.createdAt,
                host: !step || step.agentName === HOST_NAME
              }}
            >
              <CollaborationInlineProcess
                key={run.runId + message.id}
                run={run}
                message={message}
                active={active}
                running={Boolean(executing && (!step || step.status === 'running'))}
                renderMessage={
                  prose.trim() &&
                  prose.trim() !== content.trim() &&
                  !settledExtendsProse &&
                  !revisedPublishedProse
                    ? (text, isTyping) => (
                        <Reply
                          content={text}
                          streaming={isTyping}
                          hideAskHumanHelp={hideAskHumanHelp}
                          hideSuggestions={hideSuggestions}
                          onHumanHelpSubmit={onHumanHelpSubmit}
                          onSuggestionSelect={onSuggestionSelect}
                        />
                      )
                    : undefined
                }
              />
              {revisedPublishedProse || active || content ? (
                <div className={active ? 'collaboration-live-prose' : undefined}>
                  {revisedPublishedProse ? (
                    <details className="collaboration-answer-process" aria-label="处理过程">
                      <summary aria-label="处理过程">
                        <span>处理过程</span>
                        <span className="collaboration-answer-process-preview" aria-hidden>
                          ·{' '}
                          {prose.match(/^#{1,3}\s+(.+)$/mu)?.[1] ||
                            prose.split('\n').find((line) => line.trim())}
                        </span>
                        <span className="collaboration-answer-process-count">
                          {Array.from(prose).length.toLocaleString()} 字
                        </span>
                        <ChevronRight
                          size={14}
                          aria-hidden
                          className="collaboration-answer-process-chevron"
                        />
                      </summary>
                      <div className="collaboration-answer-process-body">
                        <Reply
                          content={prose}
                          hideAskHumanHelp={hideAskHumanHelp}
                          hideSuggestions={hideSuggestions}
                          onHumanHelpSubmit={onHumanHelpSubmit}
                          onSuggestionSelect={onSuggestionSelect}
                        />
                      </div>
                    </details>
                  ) : null}
                  {active ? <AuthorRunningStatus name={step?.agentName || HOST_NAME} /> : null}
                  {content ? (
                    <div
                      className={published ? 'collaboration-task-result' : undefined}
                      role={published ? 'group' : undefined}
                      aria-label={published ? '任务结果' : undefined}
                    >
                      {published && index === lastResult ? officeWarningNotice : null}
                      <Reply
                        content={content}
                        hideAskHumanHelp={hideAskHumanHelp}
                        hideSuggestions={hideSuggestions}
                        onHumanHelpSubmit={onHumanHelpSubmit}
                        onSuggestionSelect={onSuggestionSelect}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {hasTaskResult && index === lastResult ? actions(taskReference) : null}
            </AssistantStream>
          );
        })}

        <CollaborationExecutionFeedback
          run={run}
          history={history}
          hasResult={
            Boolean(hostReply(run) && hasTaskResult) || hasContinuation || Boolean(nestedAfter)
          }
          hasConditionNotice={run.eventWaits?.at(-1)?.state === 'unmet'}
          showStarting={visibleSteps.length === 0}
          onOpenPlugins={onOpenPlugins}
        />
        {nestedAfter}
      </>
    );
  }
  return (
    <>
      <AssistantStream
        history={history}
        continuation={continuation}
        contextLabel={contextLabel}
        id={run && !continuation ? collaborationHostAnchor(run.runId) : undefined}
      >
        {statusContent}
        {lifecycleStatus}
        {showHostStatus && run ? <AuthorRunningStatus name={HOST_NAME} /> : null}
        {steps
          .filter(
            (step) =>
              step.status === 'failed' &&
              !taskReplies.some((item) => item.stepId === step.id) &&
              resultText(step.output)
          )
          .map((step) => (
            <div className="collaboration-failed-step-output" key={step.id}>
              <p className="collaboration-task-result-source">{step.agentName || '智能体'}的产出</p>
              <Reply
                content={resultText(step.output)}
                hideAskHumanHelp={hideAskHumanHelp}
                hideSuggestions={hideSuggestions}
                onHumanHelpSubmit={onHumanHelpSubmit}
                onSuggestionSelect={onSuggestionSelect}
              />
            </div>
          ))}
        {!history &&
          steps
            .filter((step) => step.status === 'running')
            .map((step) => <AuthorRunningStatus key={step.id} name={step.agentName || '智能体'} />)}
        {interactionItems.length ? (
          <div className="collaboration-interaction-stack">
            {interactionItems.map((item) => (
              <div key={item.interactionId} id={collaborationInteractionAnchor(item.interactionId)}>
                {renderInteraction ? (
                  renderInteraction(item)
                ) : (
                  <CollaborationInteractionMessage item={item} />
                )}
              </div>
            ))}
          </div>
        ) : null}
        <CollaborationExecutionFeedback
          run={run}
          history={history}
          hasResult={
            Boolean(run && hostReply(run) && hasTaskResult) ||
            hasContinuation ||
            Boolean(nestedAfter)
          }
          hasConditionNotice={run?.eventWaits?.at(-1)?.state === 'unmet'}
          showStarting={visibleSteps.length === 0}
          onOpenPlugins={onOpenPlugins}
        />
        {hasDelivery ? (
          <div className="collaboration-task-result" role="group" aria-label="任务结果">
            {officeWarningNotice}
            {taskReplies.map((item) => (
              <div className="collaboration-task-result-part" key={item.stepId || 'host'}>
                <MessageHeading
                  name={item.agentName || (item.stepId ? '智能体' : HOST_NAME)}
                  host={!item.stepId}
                  time={
                    primaryItems.find(
                      (primary) =>
                        primary.kind === 'published_reply' && primary.stepId === (item.stepId || '')
                    )?.createdAt
                  }
                />
                <Reply
                  content={item.content}
                  hideAskHumanHelp={hideAskHumanHelp}
                  hideSuggestions={hideSuggestions}
                  onHumanHelpSubmit={onHumanHelpSubmit}
                  onSuggestionSelect={onSuggestionSelect}
                />
              </div>
            ))}
          </div>
        ) : null}
        {nestedAfter}
        {hasTaskResult ? actions(taskReference) : null}
      </AssistantStream>
    </>
  );
}

type RunUserInput = NonNullable<CollaborationRunView['userInputs']>[number];

function anchorId(run: CollaborationRunView, stepId: string): string {
  return stepId ? collaborationStepAnchor(run.runId, stepId) : collaborationHostAnchor(run.runId);
}

function collaborationRunUserInputPresentation(input: RunUserInput): {
  label: string;
  content: string;
} {
  const meeting = input.source === 'meeting_transcript';
  const transcript = meeting ? input.content.match(/【会议转写 ([^】]+)】([\s\S]*)$/u) : undefined;
  const formBody =
    input.source === 'form' && parseAskHumanHelpReply(input.content)
      ? input.content.slice(input.content.indexOf('\n') + 1).trim()
      : undefined;
  return {
    label: meeting
      ? `会议转写${transcript?.[1] ? ` · ${transcript[1]}` : ''}`
      : input.source === 'meeting_end'
        ? '会议结束'
        : '用户消息',
    content: transcript?.[2]?.trim() || formBody || input.content
  };
}

export function collaborationRunUserInputSearchItems(
  run: CollaborationRunView
): Array<{ id: string; content: string }> {
  return (run.userInputs ?? [])
    .filter((input) => input.source !== 'form')
    .map((input) => ({
      id: collaborationRunUserInputAnchor(run.runId, input.id),
      content: collaborationRunUserInputPresentation(input).content
    }));
}

export function collaborationAssistantSearchItems(
  run: CollaborationRunView
): Array<{ id: string; author: string; content: string }> {
  const items: Array<{ id: string; author: string; content: string }> = [];
  const replies = collaborationTaskReplies(run);
  const result = replies
    .map((reply) => stripSuggestions(assistantVisibleText(reply.content)))
    .join('\n\n');
  if (result) {
    items.push({
      id: collaborationHostAnchor(run.runId),
      author: replies.length === 1 ? replies[0]!.agentName || HOST_NAME : HOST_NAME,
      content: result
    });
  }
  for (const step of run.steps ?? []) {
    const content = stripSuggestions(stepReply(step));
    if (!content || replies.some((reply) => reply.stepId === step.id)) continue;
    items.push({
      id: collaborationStepAnchor(run.runId, step.id),
      author: step.agentName || '智能体',
      content
    });
  }
  return items;
}

export function collaborationAssistantReferences(
  run: CollaborationRunView
): ComposerMessageReference[] {
  const replies = collaborationTaskReplies(run);
  return [
    {
      id: `${run.runId}:assistant`,
      role: 'assistant' as const,
      author: replies.length === 1 ? replies[0]!.agentName || HOST_NAME : HOST_NAME,
      content: replies
        .map((reply) => stripSuggestions(assistantVisibleText(reply.content)))
        .join('\n\n')
    }
  ].filter((reference) => Boolean(reference.content));
}

function RunUserInputMessage({
  runId,
  input,
  renderAttachments,
  renderMatterTags,
  history
}: {
  runId: string;
  input: RunUserInput;
  renderAttachments?: (attachments: NonNullable<RunUserInput['attachments']>) => ReactNode;
  renderMatterTags?: (messageId: string) => ReactNode;
  history: boolean;
}) {
  const { content, label } = collaborationRunUserInputPresentation(input);
  const { rest } = extractComposerTaggedPrompt(content);
  const anchor = collaborationRunUserInputAnchor(runId, input.id);
  return (
    <section
      className={`agent-home-run-message agent-home-user-message collaboration-run-user-input${history ? ' agent-home-message-history' : ''}`}
      aria-label={label}
      data-surface="message"
      data-user-message-id={anchor}
    >
      <div>
        <div className="collaboration-message-heading is-user">
          <span>{label === '用户消息' ? '你' : label}</span>
          <MessageTime value={input.createdAt} />
          {renderMatterTags ? renderMatterTags(input.id) : null}
        </div>
        <div className="agent-home-assistant-reply agent-home-user-reply">
          <ComposerTaggedContent
            content={content}
            rest={rest ? <AgentMessageContent content={rest} /> : null}
          />
          {input.attachments?.length ? renderAttachments?.(input.attachments) : null}
        </div>
      </div>
    </section>
  );
}

function MessageHeading({ name, time, host }: { name: string; time?: string; host: boolean }) {
  return (
    <div className="collaboration-message-heading">
      {host ? (
        <img
          className="collaboration-message-avatar is-host"
          src="/collaboration/keeco-ai-avatar.svg"
          alt=""
          aria-hidden
        />
      ) : (
        <span className="collaboration-message-avatar" aria-hidden>
          {name.slice(0, 1)}
        </span>
      )}
      <strong>{name}</strong>
      <MessageTime value={time} />
    </div>
  );
}

/** Compact live status for an author still working; details live in the trace panel. */
function AuthorRunningStatus({ name }: { name: string }) {
  return (
    <div className="collaboration-author-running" role="status">
      <LoaderCircle className="agent-home-spin" size={14} aria-hidden />
      <span>{name}正在处理</span>
    </div>
  );
}

function AssistantStream({
  history,
  continuation,
  contextLabel,
  id,
  author,
  compactAuthor = false,
  children
}: {
  history: boolean;
  continuation: boolean;
  contextLabel?: string;
  id?: string;
  author?: { name: string; time: string; host: boolean };
  compactAuthor?: boolean;
  children: ReactNode;
}) {
  const body = (
    <>
      {contextLabel ? <p className="collaboration-run-context">{contextLabel}</p> : null}
      {author && !compactAuthor ? <MessageHeading {...author} /> : null}
      {children}
    </>
  );
  if (continuation) {
    return (
      <div
        className={`collaboration-run-continuation${compactAuthor ? ' collaboration-author-continuation' : ''}${author ? ' collaboration-timeline-message' : ''}`}
        id={id}
      >
        {body}
      </div>
    );
  }
  return (
    <section
      className={`agent-home-run-message agent-home-assistant-message collaboration-run-stream${compactAuthor ? ' collaboration-author-continuation' : ''}${author ? ' collaboration-timeline-message' : ''}${history ? ' agent-home-message-history' : ''}`}
      aria-label="协作回复"
      data-surface="message"
      data-assistant-message-id={id}
      data-message-author={author?.name}
      id={id}
    >
      <div>{body}</div>
    </section>
  );
}

function Reply({
  content,
  streaming = false,
  hideAskHumanHelp,
  hideSuggestions,
  onHumanHelpSubmit,
  onSuggestionSelect
}: {
  content: string;
  streaming?: boolean;
  hideAskHumanHelp?: boolean;
  hideSuggestions?: boolean;
  onHumanHelpSubmit?: (answer: string) => void;
  onSuggestionSelect?: (suggestion: string) => void;
}) {
  const visible = assistantVisibleText(useCollaborationTypewriter(content, streaming));
  if (!visible.trim()) return null;
  return (
    <div className={`agent-home-assistant-reply${streaming ? ' is-streaming' : ''}`}>
      <AgentMessageContent
        content={visible}
        hideAskHumanHelp={hideAskHumanHelp}
        hideSuggestions={hideSuggestions}
        onHumanHelpSubmit={onHumanHelpSubmit}
        onSuggestionSelect={onSuggestionSelect}
      />
    </div>
  );
}
