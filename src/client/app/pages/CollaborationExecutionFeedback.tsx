import { StateIcon } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { AlertCircle, Ban, LoaderCircle } from 'lucide-react';
import type { CollaborationRunView } from '@keeco/shared/api';
import { collectCollaborationRunInvocationItems } from './collaborationRunActivityItems';
import { invocationAction, invocationPluginName } from './collaborationInvocationGroups';
import { CollaborationMessageTime } from './CollaborationMessageTime';
import { collaborationResultText } from './collaborationTaskDelivery';

export function collaborationStepApprovalRejected(run: CollaborationRunView, stepId: string) {
  const step = run.steps.find((item) => item.id === stepId);
  if (step?.failure?.code === 'operation_approval_rejected') return true;
  const calls = collectCollaborationRunInvocationItems(run, stepId);
  const last = calls.at(-1);
  const output = last?.activity.output;
  return Boolean(
    last?.status === 'cancelled' &&
    output &&
    typeof output === 'object' &&
    !Array.isArray(output) &&
    output.failureCode === 'operation_approval_rejected'
  );
}

// Admission can fail before an agent emits a message or invokes a tool.
// Keep that durable execution fact visible without inventing an agent reply.
export function CollaborationExecutionFeedback({
  run,
  history = false,
  hasResult = false,
  hasConditionNotice = false,
  showStarting = true,

  onOpenPlugins
}: {
  run?: CollaborationRunView;
  history?: boolean;
  hasResult?: boolean;
  /** The parent already shows the unmet condition that stopped this run. */
  hasConditionNotice?: boolean;
  showStarting?: boolean;

  onOpenPlugins?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!run || run.status === 'succeeded') return null;
  const failures = run.steps.filter((step) => step.status === 'failed' && step.failure?.message);
  const latestFailures = failures.filter(
    (step, index) =>
      !failures
        .slice(index + 1)
        .some(
          (later) =>
            later.agentName === step.agentName && later.failure?.code === step.failure?.code
        )
  );
  const runFailure = run.status === 'failed' && run.failure?.message;
  // A published result suppresses a generic incomplete notice, but it must not
  // hide an explicit backend failure attached to this terminal execution.
  if (
    hasResult &&
    run.presentation.lifecycle === 'terminal' &&
    failures.length === 0 &&
    !runFailure
  )
    return null;
  const rejectedOnly =
    latestFailures.length > 0 &&
    latestFailures.every((step) => collaborationStepApprovalRejected(run, step.id));
  const terminalFailure =
    run.presentation.lifecycle === 'terminal' &&
    (run.status === 'failed' ||
      run.status === 'partial' ||
      latestFailures.some((step) => Boolean(collaborationResultText(step.output))));
  const continuing =
    !history &&
    !rejectedOnly &&
    latestFailures.length > 0 &&
    run.presentation.lifecycle === 'active' &&
    (run.status === 'planning' ||
      (run.status === 'running' && run.steps.some((step) => step.status === 'running')));
  if (continuing) {
    return (
      <aside
        className="collaboration-execution-feedback is-running"
        aria-label={interfaceCopy('执行进展')}
      >
        <LoaderCircle size={16} aria-hidden />
        <span>{interfaceCopy('任务仍在进行。')}</span>
      </aside>
    );
  }
  if (!terminalFailure && latestFailures.length) return null;
  if (terminalFailure && (latestFailures.length || runFailure)) {
    return (
      <aside
        className={
          'collaboration-execution-feedback ' + (rejectedOnly ? 'is-declined' : 'is-failed')
        }
        aria-label={rejectedOnly ? interfaceCopy('授权决定') : interfaceCopy('执行遇到问题')}
      >
        {rejectedOnly ? <Ban size={17} aria-hidden /> : <StateIcon tone="error" size={17} />}
        <div>
          {rejectedOnly ? (
            <div className="collaboration-execution-feedback-heading">
              <strong>{interfaceCopy('已拒绝本次操作')}</strong>
              <CollaborationMessageTime value={run.failure?.occurredAt || run.updatedAt} />
            </div>
          ) : null}
          {latestFailures.length ? (
            <ul>
              {latestFailures.map((step) => (
                <li key={step.id}>
                  <span>
                    {collaborationStepApprovalRejected(run, step.id)
                      ? interfaceCopy('{{v0}}：你已拒绝授权，待批准操作未执行。', {
                          v0: step.agentName || interfaceCopy('智能体')
                        })
                      : step.failure!.message}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <p>{runFailure}</p>
              {run.failure?.code === 'collaboration_plugins_unavailable' && onOpenPlugins ? (
                <ControlButton htmlType="button" onClick={onOpenPlugins}>
                  {interfaceCopy('调整插件')}
                </ControlButton>
              ) : null}
            </>
          )}
        </div>
      </aside>
    );
  }
  if (terminalFailure) {
    // Host-native runs may have no delegated steps. Show their unresolved
    // tool failures in the execution surface, without fabricating a reply.
    const calls = collectCollaborationRunInvocationItems(run);
    const latest = new Map<string, (typeof calls)[number]>();
    for (const call of calls) {
      latest.set(`${call.activity.subject}\0${call.activity.operation}`, call);
    }
    const unresolved = [...latest.values()].filter((call) => call.status === 'failed').slice(-3);
    if (unresolved.length) {
      return (
        <aside
          className="collaboration-execution-feedback is-failed"
          aria-label={interfaceCopy('执行遇到问题')}
        >
          <StateIcon tone="error" size={17} />
          <div>
            <ul>
              {unresolved.map((call) => {
                const action = invocationAction(call);
                return (
                  <li key={call.id}>
                    <span>
                      {invocationPluginName(call) || interfaceCopy('工具')}：{action.label}，
                      {action.outcome}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      );
    }
    // A satisfied condition or a successful read is not a completed task. The
    // main conversation must expose an unfinished terminal state even when the
    // user never opens the execution trace and no authored reply was published.
    if (run.status === 'partial' || run.status === 'failed') {
      if (hasConditionNotice) return null;
      return (
        <aside
          className="collaboration-execution-feedback is-incomplete"
          aria-label={interfaceCopy('任务未完成')}
        >
          <AlertCircle size={17} aria-hidden />
          <div>
            <div className="collaboration-execution-feedback-heading">
              <strong>{interfaceCopy('本轮尚未完成')}</strong>
              <CollaborationMessageTime value={run.updatedAt} />
            </div>
            <p>{interfaceCopy('本轮已停止。你可以继续对话，接着处理剩余部分。')}</p>
          </div>
        </aside>
      );
    }
    return null;
  }
  if (run.presentation.lifecycle === 'terminal') return null;
  const starting =
    !history && showStarting
      ? run.steps.filter(
          (step) =>
            step.status === 'running' &&
            !step.output &&
            !step.outputDeltas?.length &&
            !step.agentLoop?.turns.length
        )
      : [];
  if (!starting.length) return null;
  return (
    <aside
      className="collaboration-execution-feedback is-running"
      aria-label={interfaceCopy('执行进展')}
    >
      <LoaderCircle size={16} aria-hidden />
      <span>
        {interfaceCopy('正在启动 ')}
        {starting.map((step) => step.agentName || '智能体').join('、')}
      </span>
    </aside>
  );
}
