import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@keeco/shared/auth';
import { ApiError } from '@keeco/shared/api';
import {
  controlSessionGoal,
  createSessionDraft,
  createSessionGoal,
  listSessionGoals,
  type CreateSessionGoalRequest
} from './sessionApi';
import type { SessionGoalView } from './types';

const statusLabels: Record<SessionGoalView['status'], string> = {
  active: '运行中',
  paused: '已暂停',
  complete: '已完成',
  stopped: '已停止',
  budget_exhausted: '续行预算已用完'
};

/** An optional Session capability, not another chat mode or an implicit loop. */
export default function GoalPane({
  sessionId,
  role,
  revision,
  paused
}: {
  sessionId: string;
  role: string | null;
  revision: number;
  paused: boolean;
}) {
  const { user } = useAuth();
  const [goals, setGoals] = useState<SessionGoalView[]>([]);
  const [objective, setObjective] = useState('');
  const [maxWakes, setMaxWakes] = useState(3);
  const [intervalMinutes, setIntervalMinutes] = useState(10);
  const [validMinutes, setValidMinutes] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const pending = useRef<CreateSessionGoalRequest | null>(null);
  const storageKey = `keeco.session.goal.${user?.id ?? 'guest'}:${sessionId}`;
  const active = useRef(storageKey);
  active.current = storageKey;
  const canWrite = role === 'owner' || role === 'editor';
  const reload = async () => {
    const result = await listSessionGoals(sessionId);
    if (active.current !== storageKey) return;
    setGoals(result.goals);
    if (
      pending.current &&
      result.goals.some(
        (goal) => goal.id === (pending.current!.draftId ?? `goal:${pending.current!.creationToken}`)
      )
    ) {
      pending.current = null;
      try {
        window.sessionStorage.removeItem(storageKey);
      } catch {
        /* memory acknowledgement remains valid */
      }
      setObjective('');
      setError(undefined);
    }
  };
  useEffect(() => {
    let closed = false;
    void listSessionGoals(sessionId)
      .then((result) => {
        if (closed) return;
        setGoals(result.goals);
        if (
          pending.current &&
          result.goals.some(
            (goal) =>
              goal.id === (pending.current!.draftId ?? `goal:${pending.current!.creationToken}`)
          )
        ) {
          pending.current = null;
          setObjective('');
          setError(undefined);
          try {
            window.sessionStorage.removeItem(storageKey);
          } catch {
            /* best effort */
          }
        }
      })
      .catch(() => {
        if (!closed) setError('无法读取目标，请稍后重试。');
      });
    return () => {
      closed = true;
    };
  }, [sessionId, revision, user?.id]);
  useEffect(() => {
    pending.current = null;
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw) {
        const body: unknown = JSON.parse(raw);
        if (
          body &&
          typeof body === 'object' &&
          'creationToken' in body &&
          typeof body.creationToken === 'string' &&
          'objective' in body &&
          typeof body.objective === 'string' &&
          'quota' in body
        ) {
          pending.current = body as CreateSessionGoalRequest;
          setObjective(pending.current.objective);
          setError('有一个目标创建结果待确认，重试会复用原配置。');
        }
      }
    } catch {
      /* A missing cache cannot create a target or grant. */
    }
  }, [storageKey]);

  const create = async () => {
    if (lock.current || !canWrite || paused || !objective.trim()) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    const recovering = pending.current !== null;
    try {
      const draft = pending.current ? undefined : await createSessionDraft();
      const body = pending.current ?? {
        creationToken: draft!.submissionToken,
        draftId: draft!.draftId,
        objective: objective.trim(),
        nextWake: new Date().toISOString(),
        quota: { maxWakes, maxElapsedMs: validMinutes * 60_000 },
        continuationPolicy: { intervalMs: intervalMinutes * 60_000, maxWakes }
      };
      if (active.current !== storageKey) return;
      pending.current = body;
      try {
        window.sessionStorage.setItem(storageKey, JSON.stringify(body));
      } catch {
        /* memory retry is still available */
      }
      await createSessionGoal(sessionId, body);
      try {
        window.sessionStorage.removeItem(storageKey);
      } catch {
        /* memory acknowledgement remains valid */
      }
      if (active.current !== storageKey) return;
      pending.current = null;
      setObjective('');
      await reload();
    } catch (cause) {
      if (active.current === storageKey) {
        if (
          !recovering &&
          cause instanceof ApiError &&
          [400, 403, 404, 410].includes(cause.status)
        ) {
          pending.current = null;
          try {
            window.sessionStorage.removeItem(storageKey);
          } catch {
            /* best effort */
          }
        }
        setError(cause instanceof Error ? cause.message : '目标创建结果待确认，可重试原配置。');
      }
    } finally {
      lock.current = false;
      if (active.current === storageKey) setBusy(false);
    }
  };
  const control = async (
    goal: SessionGoalView,
    status: 'active' | 'paused' | 'complete' | 'stopped'
  ) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await controlSessionGoal(sessionId, goal.id, { expectedRevision: goal.revision, status });
      await reload();
    } catch (cause) {
      if (active.current === storageKey) {
        setError(cause instanceof Error ? cause.message : '操作结果待确认，请刷新目标状态。');
        await reload().catch(() => {});
      }
    } finally {
      lock.current = false;
      if (active.current === storageKey) setBusy(false);
    }
  };

  return (
    <section className="sess-goal-pane" aria-label="目标续行">
      <h3>目标</h3>
      <p>在次数和有效时长内继续处理；会话忙碌时等待空闲，不消耗续行次数。暂停、停止或授权失效后不再发起续行。</p>
      {goals.map((goal) => (
        <article key={goal.id} className="sess-activity">
          <strong>{goal.objective}</strong>
          <p>
            {statusLabels[goal.status]}
            {goal.nextWake ? ` · 下次 ${new Date(goal.nextWake).toLocaleString()}` : ''}
          </p>
          {canWrite && ['active', 'paused', 'budget_exhausted'].includes(goal.status) ? (
            <div className="sess-header-actions">
              {goal.status === 'active' ? (
                <ControlButton
                  htmlType="button"
                  disabled={busy}
                  onClick={() => void control(goal, 'paused')}
                >
                  暂停
                </ControlButton>
              ) : goal.status === 'paused' ? (
                <ControlButton
                  htmlType="button"
                  disabled={busy || paused || goal.authorization?.principalId !== user?.id}
                  onClick={() => void control(goal, 'active')}
                >
                  继续
                </ControlButton>
              ) : null}
              <ControlButton
                htmlType="button"
                disabled={busy}
                onClick={() => void control(goal, 'complete')}
              >
                完成目标
              </ControlButton>
              {goal.status !== 'budget_exhausted' ? (
                <ControlButton
                  htmlType="button"
                  disabled={busy}
                  onClick={() => void control(goal, 'stopped')}
                >
                  停止目标
                </ControlButton>
              ) : null}
            </div>
          ) : null}
        </article>
      ))}
      {canWrite ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label>
            目标内容
            <TextInput
              value={objective}
              maxLength={20_000}
              disabled={busy || Boolean(pending.current)}
              onChange={(event) => setObjective(event.target.value)}
            />
          </label>
          <label>
            最多续行次数
            <TextInput
              type="number"
              min={1}
              max={1000}
              value={maxWakes}
              disabled={busy || Boolean(pending.current)}
              onChange={(event) => setMaxWakes(Number(event.target.value))}
            />
          </label>
          <label>
            续行有效时长（分钟，含暂停）
            <TextInput
              type="number"
              min={1}
              max={43200}
              value={validMinutes}
              disabled={busy || Boolean(pending.current)}
              onChange={(event) => setValidMinutes(Number(event.target.value))}
            />
          </label>
          <p>到期后不再发起新的续行，已经开始的任务仍可完成。</p>
          <label>
            间隔（分钟）
            <TextInput
              type="number"
              min={1}
              max={1440}
              value={intervalMinutes}
              disabled={busy || Boolean(pending.current)}
              onChange={(event) => setIntervalMinutes(Number(event.target.value))}
            />
          </label>
          <ControlButton htmlType="submit" disabled={busy || paused || !objective.trim()}>
            {pending.current ? '重试原配置' : '开启目标'}
          </ControlButton>
        </form>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      <ControlButton
        htmlType="button"
        disabled={busy}
        onClick={() => void reload().catch(() => setError('无法刷新目标状态。'))}
      >
        刷新状态
      </ControlButton>
    </section>
  );
}
