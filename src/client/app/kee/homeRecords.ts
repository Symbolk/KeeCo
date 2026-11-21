import type { KeeEvent, SessionItemView } from '@keeco/contracts';
import { discussionAuthor } from '../session/discussionAuthor';
import { homeExcerpt, conciseHomeText } from '../desktop/homeOverviewData';
import { decisionSummary, decisionChoiceLabels } from '../genui/decisionPresentation';
import { goalStatusLabels } from '../session/goalPresentation';
import type { SessionDetail, SessionGoalView } from '../session/types';
import { pathTo, reviewLabels } from './KeeSessionFeed';

export type HomeKind =
  | 'reading'
  | 'queued'
  | 'access'
  | 'attention'
  | 'blocked'
  | 'question'
  | 'judgment'
  | 'review'
  | 'superseded'
  | 'quiet'
  | 'delivery'
  | 'source'
  | 'experience'
  | 'method'
  | 'application'
  | 'person'
  | 'agent'
  | 'identity'
  | 'reply'
  | 'artifact'
  | 'memory'
  | 'goal'
  | 'budget'
  | 'handoff'
  | 'run'
  | 'runtimeDecision';
export interface HomeRecord {
  kind: HomeKind;
  key: string;
  title: string;
  detail?: string | undefined;
  context: string;
  to: string;
  time?: string | undefined;
  personId?: string;
  eventId?: string;
}
export interface SessionSource {
  id: string;
  title: string;
  privateChat: boolean;
  reviewInputs?: Set<string>;
}
export interface SessionFacts {
  detail: SessionDetail | null;
  items: SessionItemView[];
  goals: SessionGoalView[];
  memory: { text: string; revision: number } | null;
  more: boolean;
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const words = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const excerpt = (value: unknown) => conciseHomeText(homeExcerpt(value), 160);
const timeOf = (value: unknown) => {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};
const scopeName = (mode: 'self' | 'represent-owner') =>
  mode === 'self' ? 'Kee 自己' : 'Kee 代表你';

export function eventRecords(events: KeeEvent[]): HomeRecord[] {
  const records: HomeRecord[] = [];
  const usedKeys = new Set<string>();
  for (const e of events) {
    const add = (
      kind: HomeKind,
      title: string,
      detail?: string,
      override: Partial<HomeRecord> = {}
    ) => {
      const base = override.key ?? kind + ':' + e.id;
      let key = base;
      for (let suffix = 2; usedKeys.has(key); suffix++) key = base + ':' + suffix;
      usedKeys.add(key);
      records.push({
        kind,
        eventId: e.id,
        title,
        detail,
        context: e.sessionTitle,
        to: pathTo(e, e.state === 'participated'),
        time: e.occurredAt,
        ...override,
        key
      });
    };
    if (e.decisionSource) {
      const source = e.attention?.currentDecision ?? e.evidence[0];
      if (source) add('source', source.quote, undefined, { to: pathTo(e, false, source.inputId) });
    }
    if (e.attention?.mode === 'active') {
      const a = e.attention;
      const paused = a.paused || (a.observationMode === 'self' && !a.selfAvailable);
      if (!paused)
        add(
          'access',
          a.observationMode === 'self' ? 'Kee 可以用自己的身份核对' : '你委托 Kee 私下核对',
          a.currentDecision?.quote ?? e.title
        );
      add(
        paused ? 'blocked' : 'attention',
        a.guidance || a.currentDecision?.quote || e.title,
        paused ? '跟进已暂停。' : a.guidance ? undefined : '有新留言时再核对。',
        { context: scopeName(a.observationMode) + ' · ' + e.sessionTitle }
      );
    }
    if (e.state === 'pending')
      add(e.progress === 'reading' ? 'reading' : 'queued', e.title, e.evidence[0]?.quote);
    if (e.state === 'failed' || e.state === 'unknown') add('blocked', e.title, e.summary);
    if (e.quiet && e.evidence[0])
      add('quiet', e.evidence[0].quote, undefined, {
        to:
          '/session/' +
          e.sessionId +
          '?highlightItem=' +
          encodeURIComponent('input:' + e.evidence[0].inputId)
      });
    if (e.state !== 'participated') continue;
    const historical = Boolean(e.corrections?.length);
    const outcome = e.reviewOutcome ? reviewLabels[e.reviewOutcome] : '';
    add(
      historical ? 'superseded' : e.reviewOf ? 'review' : 'judgment',
      e.title,
      e.evidence.at(-1)?.quote,
      {
        context: [outcome, e.sessionTitle].filter(Boolean).join(' · ')
      }
    );
    if (!historical && e.delivery)
      add('delivery', e.title, e.reviewOutcome ? reviewLabels[e.reviewOutcome] : undefined, {
        context: scopeName(e.delivery.mode) + ' · 私人判断 · ' + e.sessionTitle,
        time: e.delivery.deliveredAt
      });
    if (e.attribution) add('identity', scopeName(e.attribution.observationMode), e.title);
    if (e.watch && !historical) add('question', e.watch, e.title);
    if (e.reviewOf && e.reviewOutcome)
      add('experience', e.title, e.summary, { context: outcome + ' · ' + e.sessionTitle });
    for (const m of e.methods ?? [])
      add('method', m.guidance, undefined, {
        key: 'method:' + m.revision,
        time: m.adoptedAt,
        context: (m.active ? '正在采用' : '曾经采用') + ' · ' + e.sessionTitle
      });
    if (e.appliedMethod) add('application', e.appliedMethod.guidance, e.title);
    if (e.sourceAuthor)
      add('person', e.sourceAuthor.name, '提供了关于「' + e.title + '」的原话', {
        personId: e.sourceAuthor.id
      });
  }
  return records;
}

export function sessionRecords(source: SessionSource, facts: SessionFacts): HomeRecord[] {
  const rows: HomeRecord[] = [];
  const url = '/session/' + encodeURIComponent(source.id);
  const add = (
    kind: HomeKind,
    key: string,
    title: string,
    detail?: string,
    item?: SessionItemView,
    extra: Partial<HomeRecord> = {}
  ) => {
    rows.push({
      key: kind + ':' + source.id + ':' + key,
      kind,
      title,
      detail,
      context: source.title,
      to: item ? url + '?highlightItem=' + encodeURIComponent(item.itemId) : url,
      time: item ? timeOf(object(item.payload).timelineAt) : undefined,
      ...extra
    });
  };
  if (source.reviewInputs) {
    const requests = new Map<string, SessionItemView>();
    for (const item of facts.items) {
      const author = discussionAuthor(item);
      if (
        author?.relation?.kind === 'review' &&
        source.reviewInputs.has(author.relation.inputId) &&
        item.requestedExecution?.actorId === author.id
      )
        requests.set(item.requestedExecution.runId, item);
    }
    for (const item of facts.items) {
      const contribution = item.contribution;
      if (!contribution || item.kind !== 'agent_message') continue;
      const request = requests.get(contribution.runId);
      const author = discussionAuthor(request);
      if (!author || !request) continue;
      add(
        'agent',
        item.itemId,
        contribution.name,
        '受邀核对同一份材料 · ' + (excerpt(object(item.payload).text) || '已交付署名答复'),
        item,
        { personId: contribution.agentId }
      );
      add(
        'person',
        request.itemId,
        author.name || author.id,
        '邀请' + contribution.name + '核对这份材料',
        request,
        { personId: author.id }
      );
      requests.delete(contribution.runId);
    }
    return rows;
  }
  if (!source.privateChat) add('handoff', source.id, source.title, '你在和 Kee 的对话中交给它的事');
  if (
    facts.detail?.liveRun &&
    facts.detail.session.lifecycle === 'open' &&
    !facts.detail.session.dispatchPaused
  )
    add('run', source.id, source.title, 'Kee 正在处理这段对话。');
  for (const g of facts.goals) {
    const to = url + '?panel=goals';
    add(
      'goal',
      g.id,
      g.objective,
      goalStatusLabels[g.status] +
        (g.nextWake ? ' · 下次继续 ' + new Date(g.nextWake).toLocaleString() : ''),
      undefined,
      { to }
    );
    if (g.tokenUsage?.status === 'available')
      add('budget', g.id, g.objective, '剩余 ' + g.tokenUsage.remaining + ' token', undefined, {
        to
      });
  }
  if (facts.memory?.text.trim())
    add(
      'memory',
      source.id,
      facts.memory.text.trim(),
      '会话记忆 · 版本 ' + facts.memory.revision,
      undefined,
      { to: '/kee?memory=' + encodeURIComponent(source.id) }
    );
  for (const item of facts.items) {
    const p = object(item.payload);
    const author = discussionAuthor(item);
    if (author)
      add(
        'person',
        item.itemId,
        author.name || author.id,
        excerpt(author.excerpt) || '发表署名材料',
        item,
        { personId: author.id }
      );
    if (item.contribution && item.kind === 'agent_message') {
      add('agent', item.itemId, item.contribution.name, excerpt(p.text) || '已交付署名贡献', item, {
        personId: item.contribution.agentId
      });
    }
    if (
      item.kind === 'agent_message' &&
      p.lastEventType === 'agent.message.committed' &&
      !p.interrupted &&
      p.status !== 'failed' &&
      words(p.text)
    ) {
      add('reply', item.itemId, excerpt(p.text), item.contribution?.name ?? 'Kee 的答复', item);
    }
    if (
      item.kind === 'artifact_version' &&
      words(p.resourceId) &&
      words(p.versionRef) &&
      !p.failure &&
      p.status !== 'failed'
    ) {
      add(
        'artifact',
        item.itemId,
        words(p.name) || words(p.fileName) || words(p.title) || words(p.resourceId),
        words(p.versionRef),
        item
      );
    }
    const decision = object(p.decision);
    if (item.kind === 'notice' && words(decision.id) && words(decision.choice)) {
      add(
        'runtimeDecision',
        item.itemId,
        decisionChoiceLabels[words(decision.choice)] ?? words(decision.choice),
        decisionSummary({
          point: words(decision.point),
          choice: words(decision.choice),
          providerKind: words(decision.providerKind),
          status: words(decision.status)
        }) ?? '自动决策 · 已应用',
        item
      );
    }
  }
  return rows;
}
