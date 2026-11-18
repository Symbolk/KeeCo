import { useEffect, useRef, useState } from 'react';
import { productMeasurements } from '@keeco/shared/telemetry/product';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarDays, CircleHelp, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Button, Modal } from '@keeco/components/basic';
import { ReviewContent } from '@keeco/components/basic/ReviewContent';
import { apiCommand } from '@keeco/shared/api';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import {
  answerSessionQuestions,
  decideRunApproval,
  respondConnectionRequest
} from '../session/sessionApi';
import { SessionConnectionRequiredCard } from '@keeco/plugins/builtin/connections/client/SessionConnectionRequiredCard';
import type { ConnectionInteractionView } from '@keeco/contracts';
import InteractionDock from '../genui/InteractionDock';
import type { HomeTodo } from './homeDashboardData';

export function HomeAttentionCard({
  todo,
  onChanged,
  preview = false
}: {
  todo: HomeTodo;
  preview?: boolean;
  onChanged: () => Promise<unknown>;
}) {
  useInterfaceLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answerOpen, setAnswerOpen] = useState(false);
  const pending = useRef(false);
  const answerButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const approval = todo.approval;
    if (approval)
      productMeasurements.begin(
        'approval',
        `${approval.runId}:${approval.callId}:${approval.requestDigest}`,
        approval.runId
      );
    for (const question of todo.questions ?? (todo.question ? [todo.question] : [])) {
      const id = (question.payload as { questionId?: string } | null)?.questionId;
      if (id)
        productMeasurements.begin(
          'question',
          id,
          (question.payload as { askedByRun?: string } | null)?.askedByRun
        );
    }
    const decision = todo.decision;
    if (decision?.status === 'pending')
      productMeasurements.begin(
        'decision',
        `${todo.sessionId}:${decision.id}:${decision.digest}`,
        decision.runId
      );
  }, [todo]);
  const Icon = {
    approval: ShieldCheck,
    question: CircleHelp,
    failure: TriangleAlert,
    schedule: CalendarDays,
    connection: ShieldCheck
  }[todo.kind];
  const label = {
    approval: '授权审批',
    question: '智能体提问',
    failure: '任务失败',
    schedule: '日程确认',
    connection: '服务连接'
  }[todo.kind];
  const source =
    `/session/${encodeURIComponent(todo.sessionId)}` +
    (todo.connection ? '' : `?highlightItem=${encodeURIComponent(todo.itemId)}`);
  const act = async (action: () => Promise<unknown>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      productMeasurements.handled('attention', todo.itemId);
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('操作失败，请重试'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const decide = async (
    decision: 'approved' | 'rejected' | 'remember' | 'task',
    offerDigest?: string
  ) => {
    const request = todo.approval;
    if (!request) throw new Error(interfaceCopy('授权请求已失效，请刷新后重试'));
    if (decision !== 'rejected' && request.more > 0 && !request.fileContent && !todo.approvalInput)
      throw new Error(interfaceCopy('完整请求无法读取，请刷新后重试'));
    const result = await decideRunApproval(request.runId, request.callId, {
      requestDigest: request.requestDigest,
      decision,
      ...(offerDigest ? { offerDigest } : {})
    });
    if (['stale', 'conflict'].includes(result.outcome))
      throw new Error(interfaceCopy('授权请求已变化，请刷新后重新核对'));
    productMeasurements.handled(
      'approval',
      `${request.runId}:${request.callId}:${request.requestDigest}`
    );
  };
  const retry = async () => {
    const decision = todo.decision;
    if (!decision || decision.status !== 'pending' || !decision.candidates.includes('retry'))
      throw new Error(interfaceCopy('任务状态已变化，请打开会话核对'));
    await apiCommand(
      `/api/v1/sessions/${encodeURIComponent(todo.sessionId)}/human-decisions/${encodeURIComponent(decision.id)}/answer`,
      { digest: decision.digest, choice: 'retry' }
    );
    productMeasurements.handled('decision', `${todo.sessionId}:${decision.id}:${decision.digest}`);
  };
  const retryAllowed =
    todo.decision?.status === 'pending' && todo.decision.candidates.includes('retry');
  if (preview)
    return (
      <article className="home-attention-preview" aria-label={todo.title || interfaceCopy(label)}>
        <div>
          <strong>{todo.title || interfaceCopy(label)}</strong>
          <p>
            {interfaceCopy(label)}
            {todo.description ? ` · ${todo.description}` : ''}
          </p>
        </div>
        <Link to={source}>
          {interfaceCopy(todo.approval || todo.connection ? '查看请求' : '查看详情')}
        </Link>
      </article>
    );
  if (todo.connection)
    return (
      <HomeConnectionAttention
        todo={todo}
        request={todo.connection}
        source={source}
        onChanged={onChanged}
      />
    );
  if (todo.approval)
    return (
      <article
        className={`home-attention-card home-attention-approval home-pending-${todo.kind}`}
        aria-label={todo.title}
        onClickCapture={(event) => {
          if (event.target instanceof Element && event.target.closest('a,button'))
            productMeasurements.begin('attention', todo.itemId);
        }}
      >
        {todo.schedule && (
          <p className="home-approval-destination">
            {interfaceCopy('建议时间')}：
            {new Date(todo.schedule.startsAt).toLocaleString(interfaceLocale())}
            {' — '}
            {new Date(todo.schedule.endsAt).toLocaleTimeString(interfaceLocale(), {
              hour: '2-digit',
              minute: '2-digit'
            })}
            <br />
            {interfaceCopy('将写入')} {interfaceCopy(todo.schedule.destination)}
          </p>
        )}
        {(todo.approval.more > 0 || todo.approval.changes.some((change) => change.includes('…'))) &&
          !todo.approval.fileContent &&
          todo.approvalInput && (
            <ReviewContent
              label={interfaceCopy('完整请求')}
              sections={[{ content: todo.approvalInput }]}
            />
          )}
        <InteractionDock
          presentation="inline"
          questions={[]}
          approvals={[todo.approval]}
          onAnswer={async () => {}}
          onDecideApproval={async (_, decision, offerDigest) => {
            await decide(decision, offerDigest);
            productMeasurements.handled('attention', todo.itemId);
            await onChanged();
          }}
        />
        <Link className="home-pending-source" to={source}>
          {interfaceCopy('来源')}：{todo.sessionTitle || interfaceCopy('未命名会话')}{' '}
          <ArrowUpRight size={13} aria-hidden />
        </Link>
        {todo.sourceQuote && <blockquote>“{todo.sourceQuote}”</blockquote>}
      </article>
    );
  return (
    <article
      className={`home-attention-card home-pending-${todo.kind}`}
      aria-label={todo.title || interfaceCopy(label)}
      aria-busy={busy}
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('a,button'))
          productMeasurements.begin('attention', todo.itemId);
      }}
    >
      <span className="home-pending-icon">
        <Icon size={23} aria-hidden />
      </span>
      <div className="home-pending-content">
        <span className="home-pending-state">{interfaceCopy(label)}</span>
        <strong>{todo.title || interfaceCopy('等待答复')}</strong>
        {todo.schedule && (
          <p>
            {interfaceCopy('建议时间')}：
            {new Date(todo.schedule.startsAt).toLocaleString(interfaceLocale())} —{' '}
            {new Date(todo.schedule.endsAt).toLocaleTimeString(interfaceLocale(), {
              hour: '2-digit',
              minute: '2-digit'
            })}
            <br />
            {interfaceCopy('将写入')} {interfaceCopy(todo.schedule.destination)}
          </p>
        )}
        {todo.description && <p>{todo.description}</p>}
        <Link className="home-pending-source" to={source}>
          {interfaceCopy('来源')}：{todo.sessionTitle || interfaceCopy('未命名会话')}{' '}
          <ArrowUpRight size={13} aria-hidden />
        </Link>
        {todo.decision?.status === 'answered' && (
          <p role="status">{interfaceCopy('你的选择已保存，正在恢复任务。')}</p>
        )}
        {error && (
          <p className="home-section-status" role="alert">
            {error}
            <Button disabled={busy} onClick={() => void onChanged()}>
              {interfaceCopy('刷新')}
            </Button>
          </p>
        )}
      </div>
      <div className="home-attention-actions">
        {todo.kind === 'question' &&
          (todo.question ? (
            <Button ref={answerButton} color="primary" onClick={() => setAnswerOpen(true)}>
              {interfaceCopy('去回答')}
            </Button>
          ) : (
            <Link to={source}>{interfaceCopy('去回答')}</Link>
          ))}
        {todo.kind === 'failure' && (
          <>
            <Button
              color="primary"
              disabled={busy || !retryAllowed}
              onClick={() => void act(retry)}
            >
              {interfaceCopy('重试')}
            </Button>
            <Link to={source}>{interfaceCopy('查看详情')}</Link>
          </>
        )}
      </div>
      {todo.question && (
        <Modal
          title={interfaceCopy('回答问题')}
          open={answerOpen}
          footer={null}
          overlaySize="standard"
          onCancel={() => setAnswerOpen(false)}
          afterClose={() => answerButton.current?.focus()}
        >
          <InteractionDock
            questions={todo.questions ?? [todo.question]}
            approvals={[]}
            onDecideApproval={async () => {}}
            onAnswer={async (answers) => {
              const payload = answers.map(({ item, answer }) => ({
                questionId: (item.payload as { questionId?: string }).questionId,
                answer
              }));
              if (payload.some((answer) => !answer.questionId))
                throw new Error(interfaceCopy('问题已失效，请刷新后重试'));
              await answerSessionQuestions(
                todo.sessionId,
                payload as { questionId: string; answer: string }[]
              );
              productMeasurements.handled('attention', todo.itemId);
              await onChanged();
              setAnswerOpen(false);
            }}
          />
        </Modal>
      )}
    </article>
  );
}

function HomeConnectionAttention({
  todo,
  request,
  source,
  onChanged
}: {
  todo: HomeTodo;
  request: ConnectionInteractionView;
  source: string;
  onChanged: () => Promise<unknown>;
}) {
  const [selected, setSelected] = useState<string>();
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  useEffect(() => {
    setSelected(undefined);
    setConnected(false);
    setError('');
  }, [request.id, request.requestDigest]);
  return (
    <article className="home-attention-card home-attention-approval" aria-label={todo.title}>
      <SessionConnectionRequiredCard
        request={request}
        selectedConnectionId={selected}
        selectedConnected={connected}
        busy={busy}
        error={error}
        onSelect={(id, fresh) => {
          setSelected(id);
          setConnected(fresh === true);
        }}
        onRespond={async (response) => {
          if (pending.current) return;
          pending.current = true;
          setBusy(true);
          setError('');
          try {
            const result = await respondConnectionRequest(request.runId, request.id, {
              requestDigest: request.requestDigest,
              expectedRevision: request.revision,
              response
            });
            if (!result.ok) throw new Error(result.reason);
            if (
              result.interaction.id !== request.id ||
              result.interaction.runId !== request.runId ||
              result.interaction.requestDigest !== request.requestDigest
            )
              throw new Error(interfaceCopy('连接答复无效，请刷新后重试'));
            await onChanged();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : interfaceCopy('操作失败，请重试'));
          } finally {
            pending.current = false;
            setBusy(false);
          }
        }}
      />
      <Link className="home-pending-source" to={source}>
        {interfaceCopy('来源')}：{todo.sessionTitle || interfaceCopy('未命名会话')}{' '}
        <ArrowUpRight size={13} aria-hidden />
      </Link>
    </article>
  );
}
