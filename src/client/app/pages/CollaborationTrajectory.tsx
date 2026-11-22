import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ChevronRight, MessageSquare } from 'lucide-react';
import type { CollaborationRunView } from '@keeco/shared/api';
import { AgentMessageContent } from '@keeco/plugins/sessions/client';
import {
  collaborationMessageTimeline,
  type CollaborationInteractionItem
} from './collaborationMessageTimeline';
import { collaborationPrimaryItems } from './collaborationPrimaryProjection';
import { collaborationAgentPresentation } from './collaborationAgentPresentation';
import { CollaborationInlineProcess } from './CollaborationInlineProcess';
import { CollaborationInteractionMessage } from './CollaborationInteractionMessage';
import './CollaborationTrajectory.css';

/** Chat and trajectory consume the same durable message projection. */
export function CollaborationTrajectory({
  runs,
  onOpen
}: {
  runs: readonly CollaborationRunView[];
  onOpen: (view: 'matters' | 'artifacts' | 'memory' | 'materials' | 'members') => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const unique = [...new Map(runs.map((run) => [run.runId, run])).values()];
  return (
    <section
      className="collaboration-trajectory"
      aria-label={interfaceCopy('任务执行过程')}
      data-surface="trajectory"
    >
      <header className="collaboration-trajectory__header">
        <div>
          <h2>{interfaceCopy('对话过程')}</h2>
        </div>
        <nav aria-label={interfaceCopy('会话资源')} className="collaboration-trajectory__resources">
          <ControlButton htmlType="button" onClick={() => onOpen('matters')}>
            <spectrumIcons.task size={24} aria-hidden />
            {interfaceCopy('事项')}
          </ControlButton>
          <ControlButton htmlType="button" onClick={() => onOpen('artifacts')}>
            <spectrumIcons.office size={24} aria-hidden />
            {interfaceCopy('成果')}
          </ControlButton>
          <ControlButton htmlType="button" onClick={() => onOpen('memory')}>
            <spectrumIcons.memory size={24} aria-hidden />
            {interfaceCopy('记忆')}
          </ControlButton>
          <ControlButton htmlType="button" onClick={() => onOpen('materials')}>
            <spectrumIcons.folder size={24} aria-hidden />
            {interfaceCopy('资料')}
          </ControlButton>
          <ControlButton htmlType="button" onClick={() => onOpen('members')}>
            <spectrumIcons.team size={24} aria-hidden />
            {interfaceCopy('成员')}
          </ControlButton>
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
              aria-label={interfaceCopy('第 {{v0}} 轮', { v0: index + 1 })}
            >
              <div className="collaboration-trajectory__turn-heading">
                <strong>
                  {interfaceCopy('第 ')}
                  {index + 1}
                  {interfaceCopy(' 轮')}
                </strong>
                <span>{run.presentation.label}</span>
              </div>
              <ol className="collaboration-trajectory__events">
                {run.message ? (
                  <li className="collaboration-trajectory__event is-user">
                    <span className="collaboration-trajectory__marker">
                      <MessageSquare size={14} aria-hidden />
                    </span>
                    <div>
                      <strong>{interfaceCopy('你')}</strong>
                      <AgentMessageContent content={run.message} hideAskHumanHelp hideSuggestions />
                    </div>
                  </li>
                ) : null}
                {timeline.map((message, messageIndex) => {
                  if (message.kind === 'interaction')
                    return (
                      <li key={message.id} className="collaboration-trajectory__event is-decision">
                        <span className="collaboration-trajectory__marker">
                          <spectrumIcons.team size={24} aria-hidden />
                        </span>
                        <div>
                          <strong>{interfaceCopy('人工确认')}</strong>
                          <CollaborationInteractionMessage item={message.interaction} />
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
                          <strong>{interfaceCopy('你')}</strong>
                          <AgentMessageContent
                            content={message.input.content}
                            hideAskHumanHelp
                            hideSuggestions
                          />
                        </div>
                      </li>
                    );
                  const step = run.steps.find((item) => item.id === message.stepId);
                  const author = step?.agentName || '主助手';
                  const active =
                    !message.result &&
                    !message.statusOnly &&
                    (step
                      ? run.status === 'running' && step.status === 'running'
                      : run.status === 'planning' || run.status === 'running') &&
                    !timeline
                      .slice(messageIndex + 1)
                      .some((item) => item.kind === 'agent' && item.stepId === message.stepId);
                  const presentation = collaborationAgentPresentation(run, message, active);
                  if (
                    !presentation.content &&
                    !presentation.prose &&
                    !message.deltas.some((delta) => delta.kind === 'reasoning') &&
                    !message.invocations.length &&
                    !message.statusOnly
                  )
                    return null;
                  return (
                    <li key={message.id} className="collaboration-trajectory__event is-agent">
                      <span className="collaboration-trajectory__marker">
                        <spectrumIcons.memory size={24} aria-hidden />
                      </span>
                      <div className="collaboration-trajectory__event-body">
                        <strong>{author}</strong>
                        {message.invocations.length ? (
                          <small className="collaboration-trajectory__call-count">
                            {message.invocations.length}
                            {interfaceCopy(' 项调用')}
                          </small>
                        ) : null}
                        <CollaborationInlineProcess
                          run={run}
                          message={message}
                          active={active}
                          running={active}
                          renderMessage={
                            presentation.showProcessMessage
                              ? (text) => (
                                  <AgentMessageContent
                                    content={text}
                                    hideAskHumanHelp
                                    hideSuggestions
                                  />
                                )
                              : undefined
                          }
                        />
                        {presentation.revisedPublishedProse ? (
                          <Disclosure
                            className="collaboration-answer-process"
                            aria-label={interfaceCopy('处理过程')}
                          >
                            <Disclosure.Summary aria-label={interfaceCopy('处理过程')}>
                              <span>{interfaceCopy('处理过程')}</span>
                              <span className="collaboration-answer-process-preview" aria-hidden>
                                ·{' '}
                                {presentation.prose.match(/^#{1,3}\s+(.+)$/mu)?.[1] ||
                                  presentation.prose.split('\n').find((line) => line.trim())}
                              </span>
                              <span className="collaboration-answer-process-count">
                                {Array.from(presentation.prose).length.toLocaleString(
                                  interfaceLocale()
                                )}{' '}
                                {interfaceCopy('字')}
                              </span>
                              <ChevronRight
                                size={14}
                                aria-hidden
                                className="collaboration-answer-process-chevron"
                              />
                            </Disclosure.Summary>
                            <div className="collaboration-answer-process-body">
                              <AgentMessageContent
                                content={presentation.prose}
                                hideAskHumanHelp
                                hideSuggestions
                              />
                            </div>
                          </Disclosure>
                        ) : null}
                        {presentation.content ? (
                          <AgentMessageContent
                            content={presentation.content}
                            hideAskHumanHelp
                            hideSuggestions
                          />
                        ) : message.statusOnly ? (
                          <p>{interfaceCopy('正在处理…')}</p>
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
        <StatusNotice as="p" tone="neutral" className="collaboration-trajectory__empty">
          {interfaceCopy('当前会话还没有可展示的执行记录。')}
        </StatusNotice>
      )}
    </section>
  );
}
