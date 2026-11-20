import { conciseHomeText } from '../desktop/homeOverviewData';
import { applicationCatalog } from '@keeco/shared/applications/catalog';
import { useKeeSelection } from './useKeeSelection';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BookMarked,
  Bot,
  ChevronRight,
  Files,
  Fingerprint,
  ListChecks,
  NotebookText,
  UserRound,
  UsersRound
} from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import type { KeeEvent } from '@keeco/contracts';
import { pathTo } from './KeeSessionFeed';
import { modeName } from './KeeActivityRecords';
import { KeeExperience } from './KeeExperience';
import { Link } from 'react-router-dom';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { keeDesign, type KeeDesignSystem } from './keeDesign';
import type { HomeRecord, HomeKind } from './homeRecords';

const labels: Record<HomeKind, string> = {
  reading: '正在核对',
  queued: '等待核对',
  attention: '正在留意',
  access: '允许 Kee 做的事',
  blocked: '需要处理',
  question: '待查证',
  judgment: 'Kee 的判断',
  review: '重新核对',
  superseded: '依据已更正',
  quiet: '未打扰',
  delivery: '已送达',
  source: '你标记的决定',
  experience: '重新核对的事',
  method: '核对办法',
  application: '用过这个办法',
  person: '人',
  agent: '智能体',
  identity: '当时的身份',
  reply: '会话答复',
  artifact: '文件',
  memory: '会话记忆',
  goal: '目标',
  budget: '剩余用量',
  handoff: '转交事项',
  run: '运行中',
  runtimeDecision: '工作中的选择'
};
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});
function RecordList({ rows }: { rows: HomeRecord[] }) {
  return (
    <ul className="kee-records">
      {rows.map((r) => (
        <li key={r.key} data-kind={r.kind}>
          <Link className="kee-record-link" to={r.to}>
            {r.kind === 'memory' ? '查看会话记忆' : r.title}
          </Link>
          {r.kind === 'memory' ? (
            <p>{r.title.slice(0, 160)}</p>
          ) : (
            r.detail && r.detail !== r.title && <p>{r.detail}</p>
          )}
          <div className="kee-record-meta">
            <span>{labels[r.kind]}</span>
            <span>{r.context}</span>
            {r.time && <time dateTime={r.time}>{dateFormat.format(new Date(r.time))}</time>}
          </div>
        </li>
      ))}
    </ul>
  );
}
function Records({
  rows,
  empty,
  visible = 5
}: {
  rows: HomeRecord[];
  empty: string;
  visible?: number;
}) {
  if (!rows.length) return <p className="kee-muted">{empty}</p>;
  return (
    <>
      <RecordList rows={rows.slice(0, visible)} />
      {rows.length > visible && (
        <Disclosure className="kee-more">
          <Disclosure.Summary>再看 {rows.length - visible} 条</Disclosure.Summary>
          <RecordList rows={rows.slice(visible)} />
        </Disclosure>
      )}
    </>
  );
}
const select = (rows: HomeRecord[], ...kinds: HomeKind[]) =>
  rows.filter((r) => kinds.includes(r.kind));
function FilteredRecords({
  rows,
  filters,
  empty,
  label
}: {
  rows: HomeRecord[];
  filters: [string, HomeKind[]][];
  empty: string;
  label: string;
}) {
  const [saved, setChosen] = useKeeSelection(label);
  const chosen = filters.some(([name]) => name === saved) ? saved : '全部';
  const kinds =
    filters.find(([name]) => name === chosen)?.[1] ?? filters.flatMap(([, values]) => values);
  const matching = select(rows, ...kinds);
  return (
    <>
      <div className="kee-record-filters" role="group" aria-label={label}>
        {['全部', ...filters.map(([name]) => name)].map((name) => (
          <Button
            key={name}
            size="small"
            aria-pressed={name === chosen}
            onClick={() => setChosen(name)}
          >
            {name}
          </Button>
        ))}
      </div>
      <Records rows={matching} empty={chosen === '全部' ? empty : '还没有这类记录。'} />
    </>
  );
}
function People({ rows, uncertain }: { rows: HomeRecord[]; uncertain: boolean }) {
  const groups = new Map<string, HomeRecord[]>();
  for (const r of rows) {
    if (!r.personId) continue;
    const key = r.kind + ':' + r.personId;
    const group = groups.get(key) ?? [];
    group.push(r);
    groups.set(key, group);
  }
  if (!groups.size)
    return (
      <p className="kee-muted">
        {uncertain ? '正在读取参与这件事的人…' : '还没有人或其他智能体和 Kee 一起处理事情。'}
      </p>
    );
  return (
    <div className="kee-people">
      {[...groups.values()].map((group) => {
        const first = group[0]!;
        const name = first.title === '本人' ? '你' : first.title;
        return (
          <div key={first.kind + first.personId} className="kee-person">
            <span aria-hidden className="kee-person-avatar">
              {first.kind === 'person' ? <UserRound /> : <Bot />}
            </span>
            <div>
              <strong>{name}</strong>
              {first.kind === 'agent' && <small> · 智能体</small>}
              <p>
                <Link to={first.to}>{first.detail || first.context}</Link>
              </p>
              {group.length > 1 && (
                <Disclosure>
                  <Disclosure.Summary>另有 {group.length - 1} 次合作</Disclosure.Summary>
                  <RecordList rows={group.slice(1)} />
                </Disclosure>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
export const homeViews = {
  overview: '近况',
  work: '跟进中的事',
  decisions: '提醒和决定',
  memory: '记住的事',
  results: '文件和答复',
  people: '和谁合作',
  activity: '身份与授权'
};
export type HomeView = keyof typeof homeViews;
const viewIcons = {
  overview: NotebookText,
  work: ListChecks,
  decisions: Bell,
  memory: BookMarked,
  results: Files,
  people: UsersRound,
  activity: Fingerprint
};
export function HomeNav({ view }: { view: HomeView | undefined }) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current;
    const current = nav?.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    if (!nav || !current) return;
    const reveal = () => {
      const tab = current.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (tab.left < bounds.left) nav.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) nav.scrollLeft += tab.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [view]);
  return (
    <nav ref={strip} className="kee-home-nav" aria-label={applicationCatalog.kee.name}>
      {Object.entries(homeViews).map(([id, name]) => {
        const Icon = viewIcons[id as HomeView];
        return (
          <Link
            key={id}
            to={id === 'overview' ? '/kee' : '/kee?view=' + id}
            aria-current={id === view ? 'page' : undefined}
          >
            <Icon aria-hidden />
            {name}
          </Link>
        );
      })}
    </nav>
  );
}
export function SystemNav({ selected }: { selected: string }) {
  return (
    <nav className="kee-system-nav" aria-label="设计图目录">
      <Link to="/kee?view=panorama" aria-current={selected === 'panorama' ? 'page' : undefined}>
        完整设计图
      </Link>
      {keeDesign.map((s) => (
        <Link
          key={s.id}
          to={'/kee?system=' + s.id}
          aria-current={selected === s.id ? 'page' : undefined}
        >
          {s.name}
        </Link>
      ))}
    </nav>
  );
}
export function SystemView({
  system,
  rows,
  uncertain
}: {
  system: KeeDesignSystem;
  rows: HomeRecord[];
  uncertain: boolean;
}) {
  const [openDuty, setDuty] = useKeeSelection('duty');
  return (
    <div className="kee-system-view">
      {system.modules.map((module) => (
        <section key={module.id}>
          <h2>
            <span className="kee-module-id">{module.id}</span> {module.name}
          </h2>
          {module.duties.map((d, index) => {
            const dutyId = module.id + '.' + (index + 1);
            const related = select(rows, ...d.kinds);
            return (
              <Disclosure key={d.label} className="kee-duty" open={openDuty === dutyId}>
                <Disclosure.Summary
                  onClick={(event) => {
                    event.preventDefault();
                    setDuty(openDuty === dutyId ? '' : dutyId);
                  }}
                >
                  {d.label}
                  <small>
                    {!d.kinds.length
                      ? '尚未接入'
                      : related.length
                        ? related.length + ' 条相关记录'
                        : uncertain
                          ? '来源未读全'
                          : '暂无记录'}
                  </small>
                </Disclosure.Summary>
                {d.kinds.length ? (
                  <Records
                    rows={related}
                    visible={2}
                    empty={uncertain ? '相关来源尚未全部读取。' : '目前可见的来源中没有对应记录。'}
                  />
                ) : (
                  <p className="kee-muted">这项职责尚未接入可核实的记录来源。</p>
                )}
              </Disclosure>
            );
          })}
        </section>
      ))}
    </div>
  );
}

const journalDay = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long'
});
const journalTime = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

function JournalEntry({
  row,
  event,
  lead
}: {
  row: HomeRecord;
  event?: KeeEvent | undefined;
  lead: boolean;
}) {
  const earlier = event?.evidence[0];
  const incoming = event?.evidence.at(-1);
  const kind =
    row.kind === 'delivery'
      ? '发出提醒'
      : row.kind === 'judgment'
        ? '形成判断'
        : row.kind === 'method'
          ? '记下做法'
          : labels[row.kind];
  return (
    <article className="kee-journal-entry" data-kind={row.kind}>
      <div className="kee-journal-stamp">
        {row.time && <time dateTime={row.time}>{journalTime.format(new Date(row.time))}</time>}
        <span>{kind}</span>
      </div>
      <div className="kee-entry-body">
        <Link className="kee-entry-title" to={row.to}>
          {row.kind === 'memory' ? conciseHomeText(row.title, 160) : row.title}
        </Link>
        {lead && incoming?.quote && incoming.quote !== row.title && (
          <blockquote>{incoming.quote}</blockquote>
        )}
        <small>
          {event?.delivery ? modeName(event.delivery.mode) + '交付 · ' : ''}
          {event?.sessionTitle ?? row.context}
        </small>
        {event && lead && (
          <div className="kee-entry-actions">
            {earlier && incoming && earlier.inputId !== incoming.inputId && (
              <Disclosure>
                <Disclosure.Summary>当时怎么约定的</Disclosure.Summary>
                <p>{earlier.quote}</p>
              </Disclosure>
            )}
            <Link to={pathTo(event, true)}>
              查看这次判断
              <ArrowUpRight aria-hidden />
            </Link>
          </div>
        )}
      </div>
    </article>
  );
}

function Journal({
  rows,
  events,
  uncertain
}: {
  rows: HomeRecord[];
  events: KeeEvent[];
  uncertain: boolean;
}) {
  const [limit, setLimit] = useState(6);
  const byId = new Map(events.map((e) => [e.id, e]));
  const days = new Map<
    string,
    { date: string; groups: { session?: string | undefined; rows: HomeRecord[] }[] }
  >();
  const activity = select(
    rows,
    'delivery',
    'judgment',
    'review',
    'superseded',
    'method',
    'artifact',
    'reply',
    'memory',
    'runtimeDecision'
  ).filter(
    (r) =>
      !(
        (r.kind === 'judgment' || r.kind === 'review') &&
        r.eventId &&
        byId.get(r.eventId)?.delivery
      )
  );
  for (const row of activity.slice(0, limit)) {
    const date = row.time ? new Date(row.time) : null;
    const key = date?.toDateString() ?? '';
    const day = days.get(key) ?? {
      date: date ? journalDay.format(date) : '时间未留存',
      groups: []
    };
    const session = row.eventId ? byId.get(row.eventId)?.sessionId : undefined;
    const last = day.groups.at(-1);
    if (session && last?.session === session) last.rows.push(row);
    else day.groups.push({ session, rows: [row] });
    days.set(key, day);
  }
  const entry = (r: HomeRecord) => (
    <JournalEntry
      key={r.key}
      row={r}
      lead={r === activity[0]}
      event={
        r.eventId && ['delivery', 'judgment', 'review'].includes(r.kind)
          ? byId.get(r.eventId)
          : undefined
      }
    />
  );
  return (
    <section className="kee-journal">
      <h2>工作动态</h2>
      {!days.size && (
        <p className="kee-muted">{uncertain ? '正在读取工作记录…' : '还没有提醒、交付或记忆。'}</p>
      )}
      {Array.from(days, ([key, day]) => (
        <section className="kee-journal-day" key={key}>
          <h3>{day.date}</h3>
          <ol>
            {day.groups.map(({ rows: group }) => (
              <li key={group[0]!.key}>
                {entry(group[0]!)}
                {group.length > 1 && (
                  <Disclosure className="kee-journal-more">
                    <Disclosure.Summary>同一会话还有 {group.length - 1} 条记录</Disclosure.Summary>
                    {group.slice(1).map(entry)}
                  </Disclosure>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
      {activity.length > limit && (
        <Button className="kee-journal-older" onClick={() => setLimit(limit + 12)}>
          查看更早的动态 <ChevronRight aria-hidden />
        </Button>
      )}
    </section>
  );
}
function Working({
  rows,
  uncertain,
  preview = false
}: {
  rows: HomeRecord[];
  uncertain: boolean;
  preview?: boolean;
}) {
  const work = select(rows, 'reading', 'run', 'queued', 'attention', 'blocked');
  const ordered = [
    ...select(work, 'blocked'),
    ...select(work, 'reading', 'run', 'queued'),
    ...select(work, 'attention')
  ];
  return (
    <section className="kee-working">
      <div className="kee-section-heading">
        <h2>{preview ? '正在跟进' : '正在跟进的事'}</h2>
        {preview && work.length > 1 && (
          <Link to="/kee?view=work">
            全部 {work.length} 件 <ChevronRight aria-hidden />
          </Link>
        )}
      </div>
      <Records
        rows={preview ? ordered.slice(0, 1) : ordered}
        visible={6}
        empty={uncertain ? '正在读取跟进事项…' : '目前没有正在跟进的事。'}
      />
    </section>
  );
}
export function HomeOverview({
  rows,
  events,
  uncertain,
  view
}: {
  rows: HomeRecord[];
  events: KeeEvent[];
  uncertain: boolean;
  view: HomeView;
}) {
  const empty = (s: string) => (uncertain ? '还有一些记录正在读取。' : s);
  switch (view) {
    case 'work':
      return (
        <div className="kee-reader kee-work-reader">
          <Working rows={rows} uncertain={uncertain} />
          <section>
            <h2>相关材料和约定</h2>
            <FilteredRecords
              label="材料类型"
              rows={rows}
              filters={[
                ['原话', ['source']],
                ['待办', ['goal', 'handoff', 'question']],
                ['允许 Kee 做的事', ['access']]
              ]}
              empty={empty('还没有材料或约定。')}
            />
          </section>
        </div>
      );
    case 'decisions':
      return (
        <div className="kee-reader">
          <section>
            <h2>提醒和决定</h2>
            <FilteredRecords
              label="提醒类型"
              rows={rows}
              filters={[
                ['Kee 的判断', ['judgment', 'review']],
                ['你的决定', ['source']],
                ['工作中的选择', ['runtimeDecision']],
                ['没有发出提醒', ['quiet']],
                ['已更正', ['superseded']]
              ]}
              empty={empty('还没有提醒或决定。')}
            />
          </section>
        </div>
      );
    case 'memory':
      return (
        <div className="kee-reader kee-memory-reader">
          <section>
            <h2>Kee 记住了什么</h2>
            <Records
              rows={select(rows, 'method', 'memory')}
              visible={5}
              empty={empty('还没有保存的做法或对话记忆。')}
            />
          </section>
          <KeeExperience events={events} />
        </div>
      );
    case 'results':
      return (
        <div className="kee-reader">
          <section>
            <h2>文件和答复</h2>
            <FilteredRecords
              label="成果类型"
              rows={rows}
              filters={[
                ['文件', ['artifact']],
                ['答复', ['reply']]
              ]}
              empty={empty('还没有文件或答复。')}
            />
          </section>
        </div>
      );
    case 'people':
      return (
        <div className="kee-reader">
          <section>
            <h2>谁和 Kee 一起做过事</h2>
            <People rows={select(rows, 'person', 'agent')} uncertain={uncertain} />
          </section>
        </div>
      );
  }
  const partner = select(rows, 'person', 'agent')[0];
  const saved = select(rows, 'method', 'memory')[0];
  return (
    <div className="kee-overview">
      <Journal rows={rows} events={events} uncertain={uncertain} />
      <aside className="kee-aside">
        <Working rows={rows} uncertain={uncertain} preview />
        {saved && (
          <section className="kee-saved">
            <div className="kee-section-heading">
              <h2>最近记住的事</h2>
              <Link to="/kee?view=memory">
                全部记忆 <ChevronRight aria-hidden />
              </Link>
            </div>
            <Link className="kee-saved-text" to={saved.to}>
              {conciseHomeText(saved.title, 160)}
            </Link>
            <small>{saved.context}</small>
          </section>
        )}
        {partner && (
          <section className="kee-partner">
            <div className="kee-section-heading">
              <h2>最近协作</h2>
              <Link to="/kee?view=people">
                合作记录 <ChevronRight aria-hidden />
              </Link>
            </div>
            <People rows={[partner]} uncertain={uncertain} />
          </section>
        )}
      </aside>
    </div>
  );
}
