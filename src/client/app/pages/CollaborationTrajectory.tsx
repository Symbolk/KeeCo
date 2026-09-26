import { Bot, FileText, ListChecks, MessageSquare, Users } from 'lucide-react';
import type { CollaborationRunView } from '@tlaic/shared/api';
import { AgentMessageContent } from '@tlaic/shared/agent';
import {
  collaborationMessageTimeline,
  type CollaborationInteractionItem
} from './collaborationMessageTimeline';
import { collaborationPrimaryItems } from './collaborationPrimaryProjection';
import { CollaborationRunInvocationTrace } from './CollaborationRunInvocationTrace';
import { assistantVisibleText } from './assistantVisibleText';
import './CollaborationTrajectory.css';

/** Chat and trajectory consume the same durable message projection. */
export function CollaborationTrajectory({
  runs,
  onOpen
}: {
  runs: readonly CollaborationRunView[];
  onOpen: (view: 'matters' | 'artifacts' | 'memory' | 'materials' | 'members') => void;
}) {
  const unique = [...new Map(runs.map((run) => [run.runId, run])).values()];
  return (
    <section className="collaboration-trajectory" aria-label="协作过程" data-surface="trajectory">
      <header className="collaboration-trajectory__header">
        <div>
          <span className="collaboration-trajectory__eyebrow">执行轨迹</span>
          <h2>对话过程</h2>
          <p>按消息、智能体与调用发生的顺序查看；结果仍以实际回执为准。</p>
        </div>
        <nav aria-label="协作资源" className="collaboration-trajectory__resources">
          <button type="button" onClick={() => onOpen('matters')}>
            <ListChecks size={14} aria-hidden />
            事项
          </button>
          <button type="button" onClick={() => onOpen('artifacts')}>
            <FileText size={14} aria-hidden />
            成果
          </button>
          <button type="button" onClick={() => onOpen('memory')}>
            <Bot size={14} aria-hidden />
            记忆
          </button>
          <button type="button" onClick={() => onOpen('materials')}>
            <FileText size={14} aria-hidden />
            资料
          </button>
          <button type="button" onClick={() => onOpen('members')}>
            <Users size={14} aria-hidden />
            成员
          </button>
        </nav>
      </header>
      {unique.length ? (
        unique.map((run, index) => {
          const interactions = collaborationPrimaryItems(run).filter(
            (item): item is CollaborationInteractionItem => item.kind === 'interaction'
          );
          const timeline = collaborationMessageTimeline(run, interactions);
          return (
            <section
              className="collaboration-trajectory__turn"
              key={run.runId}
              aria-label={`第 ${index + 1} 轮`}
            >
              <div className="collaboration-trajectory__turn-heading">
                <strong>第 {index + 1} 轮</strong>
                <span>{run.presentation.label}</span>
              </div>
              <ol className="collaboration-trajectory__events">
                {run.message ? (
                  <li className="collaboration-trajectory__event is-user">
                    <span className="collaboration-trajectory__marker">
                      <MessageSquare size={14} aria-hidden />
                    </span>
                    <div>
                      <strong>你</strong>
                      <AgentMessageContent content={run.message} hideAskHumanHelp hideSuggestions />
                    </div>
                  </li>
                ) : null}
                {timeline.map((message) => {
                  if (message.kind === 'interaction')
                    return (
                      <li key={message.id} className="collaboration-trajectory__event is-decision">
                        <span className="collaboration-trajectory__marker">
                          <Users size={14} aria-hidden />
                        </span>
                        <div>
                          <strong>人工确认</strong>
                          <p>{message.interaction.state}</p>
                        </div>
                      </li>
                    );
                  if (message.kind === 'user')
                    return (
                      <li key={message.id} className="collaboration-trajectory__event is-user">
                        <span className="collaboration-trajectory__marker">
                          <MessageSquare size={14} aria-hidden />
                        </span>
                        <div>
                          <strong>你</strong>
                          <AgentMessageContent
                            content={message.input.content}
                            hideAskHumanHelp
                            hideSuggestions
                          />
                        </div>
                      </li>
                    );
                  const author =
                    run.steps.find((step) => step.id === message.stepId)?.agentName || '协作主持';
                  const prose = assistantVisibleText(
                    message.content ||
                      message.deltas
                        .filter((delta) => delta.kind === 'message')
                        .map((delta) => delta.text)
                        .join('')
                  );
                  const reasoning = message.deltas
                    .filter((delta) => delta.kind === 'reasoning')
                    .map((delta) => delta.text)
                    .join('')
                    .trim();
                  if (!prose && !reasoning && !message.invocations.length && !message.statusOnly)
                    return null;
                  return (
                    <li key={message.id} className="collaboration-trajectory__event is-assistant">
                      <span className="collaboration-trajectory__marker">
                        <Bot size={14} aria-hidden />
                      </span>
                      <div className="collaboration-trajectory__event-body">
                        <strong>{author}</strong>
                        {prose ? (
                          <AgentMessageContent content={prose} hideAskHumanHelp hideSuggestions />
                        ) : message.statusOnly ? (
                          <p>正在处理…</p>
                        ) : null}
                        {reasoning ? (
                          <details>
                            <summary>思考过程</summary>
                            <AgentMessageContent
                              content={reasoning}
                              hideAskHumanHelp
                              hideSuggestions
                            />
                          </details>
                        ) : null}
                        {message.invocations.length ? (
                          <details open className="collaboration-trajectory__calls">
                            <summary>{message.invocations.length} 项调用</summary>
                            <CollaborationRunInvocationTrace
                              run={run}
                              items={message.invocations}
                              running={run.status === 'running'}
                            />
                          </details>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })
      ) : (
        <p className="collaboration-trajectory__empty">本协作还没有可展示的过程。</p>
      )}
    </section>
  );
}
