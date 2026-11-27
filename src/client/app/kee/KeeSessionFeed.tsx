import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Select } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { KeeEvent, KeeObservationMode } from '@keeco/contracts';
import { ContentState } from '@keeco/components/basic/ContentState';
import { Button, TextArea } from '@keeco/components/basic/Controls';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { adaptiveRefetchInterval } from '@keeco/shared/hooks/adaptiveRefetchInterval';
import { HIGHLIGHTS_CHANGED_EVENT } from '../session/highlightsShared';
import inbox from './assets/inbox.svg';
import participated from './assets/participated.svg';
import received from './assets/received.svg';
import './keeWorkspace.css';

const labels: Record<KeeEvent['state'], string> = {
  received: '已收到',
  participated: 'Kee 已核对',
  pending: '核对中',
  failed: '核对失败',
  unknown: '暂时无法确认'
};

export const reviewLabels: Record<NonNullable<KeeEvent['reviewOutcome']>, string> = {
  supported: '核对后，原来的提醒仍然成立',
  withdrawn: 'Kee 撤回了之前的提醒',
  undetermined: '目前还不能确定'
};

export function pathTo(event: KeeEvent, evidence = false, inputId?: string) {
  const query = new URLSearchParams({ panel: 'kee', keeEvent: event.id });
  if (evidence) query.set('keeEvidence', '1');
  if (inputId) query.set('highlightItem', 'input:' + inputId);
  return '/session/' + encodeURIComponent(event.sessionId) + '?' + query;
}
const keeEventsRefetchInterval = adaptiveRefetchInterval<{ events: KeeEvent[] }>({
  activeMs: 4000,
  maxMs: 24_000,
  isActive: (data) => Boolean(data?.events.some((event) => event.state === 'pending'))
});

export function useEvents(sessionId?: string, policyRevision?: number) {
  const { user } = useAuth();
  const enabled = user?.kind === 'local-owner' && !hasMobileNativeCarrier();
  const query = useQuery({
    queryKey: ['kee-events', user?.ownerId, user?.tenantId, user?.id, sessionId, policyRevision],
    queryFn: ({ signal }) =>
      apiGet<{ events: KeeEvent[] }>('/api/v1/kee/events', {
        query: sessionId ? { sessionId } : {},
        signal
      }),
    enabled,
    refetchInterval: keeEventsRefetchInterval,
    retry: false,
    gcTime: 0
  });
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void query.refetch();
    window.addEventListener(HIGHLIGHTS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(HIGHLIGHTS_CHANGED_EVENT, refresh);
  }, [enabled, query.refetch]);
  return query;
}
export function ReadError({ retry }: { retry: () => void }) {
  return (
    <ContentState
      tone="error"
      title="暂时读不到 Kee 的记录"
      actions={<Button onClick={retry}>重新读取</Button>}
    />
  );
}

function DecisionAttention({
  sessionId,
  eventId,
  attention
}: {
  sessionId: string;
  eventId: string;
  attention: NonNullable<KeeEvent['attention']>;
}) {
  const client = useQueryClient();
  const field = useId();
  const [editing, setEditing] = useState(false);
  const [guidance, setGuidance] = useState(attention.guidance ?? '');
  const active = attention.mode === 'active';
  const [mode, setMode] = useState<KeeObservationMode>(attention.observationMode);
  const invite = useMutation({
    mutationFn: async (from: number) => {
      const subject = await apiGet<{ id: string }>('/api/v1/kee/identity');
      await apiCommand('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/members', {
        principalType: 'agent',
        principalId: subject.id,
        role: 'viewer',
        historyGrant: false,
        historyFromInputSeq: from
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['kee-events'] });
      setMode('self');
    }
  });
  const change = useMutation({
    mutationFn: (value: string | null) =>
      apiCommand('/api/v1/kee/events/' + encodeURIComponent(eventId) + '/attention', {
        expectedRevision: attention.revision,
        guidance: value,
        observationMode: mode
      }),
    onSuccess: async () => {
      setEditing(false);
      await client.invalidateQueries({ queryKey: ['kee-events'] });
    },
    onError: () => client.invalidateQueries({ queryKey: ['kee-events'] })
  });
  return (
    <div className="kee-attention">
      {active && (
        <StatusNotice as="p" tone="warning">
          {attention.observationMode === 'self' && !attention.selfAvailable
            ? '关注已暂停，Kee 的成员身份无法读取这项决定'
            : '正在留意'}
          {attention.guidance ? ' · ' + attention.guidance : ''}
        </StatusNotice>
      )}
      {active && (
        <small>
          {attention.observationMode === 'self' ? '观察身份：Kee 自己' : '观察身份：Kee 代表我'}
        </small>
      )}
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate(guidance);
          }}
        >
          <label htmlFor={field + '-identity'}>本次关注使用的身份</label>
          <Select<KeeObservationMode>
            id={field + '-identity'}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'represent-owner', label: 'Kee 代表我' },
              { value: 'self', label: 'Kee 自己的成员身份', disabled: !attention.selfAvailable }
            ]}
          />
          {!attention.selfAvailable && (
            <small>以 Kee 自己的身份观察，需要 Kee 加入此会话并能读取这项决定。</small>
          )}
          {attention.inviteFromInputSeq !== undefined && (
            <Button
              disabled={invite.isPending}
              onClick={() => invite.mutate(attention.inviteFromInputSeq!)}
            >
              邀请 Kee 作为查看者，从这项决定起阅读会话
            </Button>
          )}
          {invite.error && (
            <StatusNotice as="p" tone="error" role="alert">
              {invite.error.message}
            </StatusNotice>
          )}
          <label htmlFor={field}>关注条件（可选）</label>
          <TextArea
            rows={2}
            id={field}
            maxLength={300}
            value={guidance}
            onChange={(event) => setGuidance(event.target.value)}
          />
          <small>
            每个会话可留意一项决定。开启后，Kee 会用默认模型私下核对你在这里单独发表的新留言。
          </small>
          <div>
            <Button htmlType="submit" disabled={change.isPending}>
              {active ? '保存条件' : attention.mode === 'replace' ? '更换关注决定' : '开始留意'}
            </Button>
            <Button disabled={change.isPending} onClick={() => setEditing(false)}>
              取消
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <Button
            onClick={() => {
              setGuidance(attention.guidance ?? '');
              setMode(attention.observationMode);
              setEditing(true);
            }}
          >
            {active
              ? '修改关注条件'
              : attention.mode === 'replace'
                ? '改为留意这项决定'
                : '留意这项决定'}
          </Button>
          {active && (
            <Button disabled={change.isPending} onClick={() => change.mutate(null)}>
              停止留意
            </Button>
          )}
        </div>
      )}
      {change.error && (
        <StatusNotice as="p" tone="error" role="alert">
          {change.error.message}
        </StatusNotice>
      )}
    </div>
  );
}

function AdoptReviewMethod({ eventId, revision }: { eventId: string; revision: string }) {
  const [guidance, setGuidance] = useState('');
  const field = useId();
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: () =>
      apiCommand('/api/v1/kee/events/' + encodeURIComponent(eventId) + '/method', {
        expectedRevision: revision,
        guidance
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['kee-events'] })
  });
  return (
    <Disclosure className="kee-attention">
      <Disclosure.Summary>调整下次核对的办法</Disclosure.Summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate();
        }}
      >
        <label htmlFor={field}>以后核对这项决定时，Kee 应该怎样做？</label>
        <TextArea
          id={field}
          rows={2}
          required
          maxLength={300}
          value={guidance}
          onChange={(e) => setGuidance(e.target.value)}
        />
        <small>你写下的办法会替换本会话这项决定的关注条件。</small>
        <Button htmlType="submit" disabled={!guidance.trim() || change.isPending}>
          采用到下次核对
        </Button>
        {change.error && (
          <StatusNotice as="p" tone="error" role="alert">
            {change.error.message}
          </StatusNotice>
        )}
      </form>
    </Disclosure>
  );
}

function SessionEvent({
  event,
  selected,
  expanded
}: {
  event: KeeEvent;
  selected: boolean;
  expanded: boolean;
}) {
  const client = useQueryClient();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected, expanded]);
  const retry = useMutation({
    mutationFn: () =>
      apiCommand('/api/v1/kee/events/' + encodeURIComponent(event.id) + '/retry', {}),
    onSuccess: () => client.invalidateQueries({ queryKey: ['kee-events'] })
  });
  const work = event.state === 'participated';
  const first = event.evidence[0];
  return (
    <li
      ref={ref}
      className="kee-event"
      data-state={event.state}
      aria-current={selected ? 'location' : undefined}
    >
      <div className="kee-event-meta">
        <img src={work ? participated : received} alt="" />
        <span>{labels[event.state]}</span>
        <time dateTime={event.occurredAt}>
          {new Date(event.occurredAt).toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
          })}
        </time>
      </div>
      {event.corrections?.length && <strong>当时的判断 · 依据已更正</strong>}
      {event.reviewOutcome && <strong>{reviewLabels[event.reviewOutcome]}</strong>}
      <h3>{event.title}</h3>
      {event.summary &&
        (work ? (
          <Disclosure>
            <Disclosure.Summary>Kee 当时怎么想的</Disclosure.Summary>
            <p>{event.summary}</p>
          </Disclosure>
        ) : (
          <p>{event.summary}</p>
        ))}
      {event.corrections?.map((c) => (
        <blockquote key={c.inputId}>
          <p>{c.quote}</p>
          <Link to={pathTo(event, true, c.inputId)}>定位更正后的原话 ↗</Link>
        </blockquote>
      ))}
      {event.reviewOf && (
        <Link to={pathTo({ ...event, id: event.reviewOf }, true)}>查看 Kee 当时的判断 ↗</Link>
      )}
      {event.appliedMethod && (
        <p>
          本次采用的办法 · {event.appliedMethod.guidance}
          {event.appliedMethod.reviewId && (
            <Link to={pathTo({ ...event, id: event.appliedMethod.reviewId }, true)}>
              查看办法的来由 ↗
            </Link>
          )}
        </p>
      )}
      {event.adoptedMethod && <p>已采用到本项关注 · {event.adoptedMethod}</p>}
      {event.attention?.currentDecision && (
        <p>
          当前决定 · {event.attention.currentDecision.quote}{' '}
          <Link to={pathTo(event, false, event.attention.currentDecision.inputId)}>
            定位当前决定 ↗
          </Link>
        </p>
      )}
      {event.methodRevision && (
        <AdoptReviewMethod
          key={event.methodRevision}
          eventId={event.id}
          revision={event.methodRevision}
        />
      )}
      {event.state === 'received' && first && (
        <Link to={pathTo(event, false, first.inputId)}>定位决定原话 ↗</Link>
      )}
      {event.attention && (
        <DecisionAttention
          key={event.attention.revision ?? event.id}
          sessionId={event.sessionId}
          eventId={event.id}
          attention={event.attention}
        />
      )}
      {work && !expanded && <Link to={pathTo(event, true)}>看 Kee 参考的原话 ↗</Link>}
      {expanded && work && (
        <section className="kee-evidence" aria-label="这次核对参考的原话">
          <strong>
            {event.reviewOf
              ? '重新核对时参考的原话'
              : event.kind === 'observation'
                ? '当时的约定和新收到的留言'
                : '更正前后的约定'}
          </strong>
          {event.attribution && (
            <p>
              {event.attribution.observationMode === 'self'
                ? 'Kee 以自己的会话成员身份观察。'
                : 'Kee 代表你观察，依据是你授予的' +
                  (event.attribution.authority.kind === 'attention'
                    ? '关注范围。'
                    : '决定核对权限。')}
              这次判断由 Kee 署名。
            </p>
          )}
          {event.delivery && (
            <p>
              {event.delivery.mode === 'self'
                ? 'Kee 以自己的身份交付了这条私人判断。'
                : 'Kee 按你的委托交付了这条私人判断。'}
            </p>
          )}
          {event.evidence.map((e, i) => (
            <blockquote key={e.inputId}>
              <p>{e.quote}</p>
              <Link to={pathTo(event, true, e.inputId)}>
                {i === 0
                  ? '看原来的决定'
                  : event.kind === 'observation'
                    ? '看这条留言'
                    : '看更正的原话'}{' '}
                ↗
              </Link>
            </blockquote>
          ))}
          <Link to={pathTo(event)}>收起原话</Link>
        </section>
      )}
      {event.retryable && (
        <Button disabled={retry.isPending} onClick={() => retry.mutate()}>
          重新核对
        </Button>
      )}
      {retry.error && (
        <StatusNotice as="p" tone="error" role="alert">
          {retry.error.message}
        </StatusNotice>
      )}
    </li>
  );
}
export function KeeSessionFeed({
  sessionId,
  policyRevision
}: {
  sessionId: string;
  policyRevision: number;
}) {
  const query = useEvents(sessionId, policyRevision);
  const [params] = useSearchParams();
  const id = params.get('keeEvent');
  return (
    <section className="kee-feed" aria-label="Kee 在这段对话里的记录">
      <h2>Kee 在这段对话里的记录</h2>
      {query.isError ? (
        <ReadError retry={() => void query.refetch()} />
      ) : !query.data ? (
        <StatusNotice as="p" tone="loading" role="status">
          正在读取…
        </StatusNotice>
      ) : !query.data.events.length ? (
        <div className="kee-empty">
          <img src={inbox} alt="" />
          <h3>Kee 在这段对话里还没有记录</h3>
        </div>
      ) : (
        <ol>
          {query.data.events.map((event) => (
            <SessionEvent
              key={event.id}
              event={event}
              selected={id === event.id}
              expanded={id === event.id && params.get('keeEvidence') === '1'}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
