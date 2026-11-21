import { useKeeSelection } from './useKeeSelection';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Image as Picture } from 'lucide-react';
import { Button, Select } from '@keeco/components/basic';
import type { KeeEvent } from '@keeco/contracts';
import { pathTo, reviewLabels } from './KeeSessionFeed';
import panorama from './assets/kee-panorama-continuity.webp';

interface Step {
  label: string;
  title: string;
  body: string;
  href: string;
  at?: string;
}
function experienceSteps(review: KeeEvent, events: KeeEvent[]): Step[] {
  const steps: Step[] = [];
  const original = events.find(
    (e) =>
      e.id === review.reviewOf && e.sessionId === review.sessionId && e.state === 'participated'
  );
  if (original) {
    steps.push({
      label: '原判断',
      title: original.title,
      body: original.evidence.at(-1)?.quote ?? original.title,
      href: pathTo(original, true),
      at: original.occurredAt
    });
    for (const source of review.evidence.filter(
      (n) => !original.evidence.some((o) => o.inputId === n.inputId)
    )) {
      steps.push({
        label: '材料更正',
        title: source.quote,
        body: source.quote,
        href: pathTo(review, true, source.inputId)
      });
    }
  }
  steps.push({
    label: '重新判断',
    title: review.reviewOutcome ? reviewLabels[review.reviewOutcome] : review.title,
    body: review.evidence.at(-1)?.quote ?? review.title,
    href: pathTo(review, true),
    at: review.delivery?.deliveredAt ?? review.occurredAt
  });
  const next = events.find(
    (e) =>
      e.sessionId === review.sessionId &&
      e.state === 'participated' &&
      e.appliedMethod?.reviewId === review.id
  );
  const method = next
    ? review.methods?.find(
        (m) => m.guidance === next.appliedMethod?.guidance && m.adoptedAt <= next.occurredAt
      )
    : review.methods?.[0];
  if (method)
    steps.push({
      label: '采用办法',
      title: method.guidance,
      body: method.guidance,
      href: pathTo(review, true),
      at: method.adoptedAt
    });
  if (next)
    steps.push({
      label: '后来应用',
      title: next.title,
      body: next.evidence.at(-1)?.quote ?? next.title,
      href: pathTo(next, true),
      at: next.delivery?.deliveredAt ?? next.occurredAt
    });
  return steps;
}
export function KeeExperience({ events }: { events: KeeEvent[] }) {
  const reviews = events.filter((e) => e.state === 'participated' && e.reviewOf && e.reviewOutcome);
  const [choice, setChoice] = useKeeSelection('experience');
  const review = reviews.find((e) => e.id === choice) ?? reviews[0];
  if (!review) return null;
  return (
    <section className="kee-experience">
      <div className="kee-section-heading">
        <h2>
          {events.find((e) => e.id === review.reviewOf && e.sessionId === review.sessionId)
            ?.title ?? review.title}
          ，后来怎么样了？
        </h2>
        {reviews.length > 1 ? (
          <Select
            aria-label="换一件事看经过"
            value={review.id}
            onChange={setChoice}
            options={reviews.map((r) => ({ value: r.id, label: r.sessionTitle + ' · ' + r.title }))}
          />
        ) : (
          <small>{review.sessionTitle}</small>
        )}
      </div>
      <ExperienceSteps key={review.id} steps={experienceSteps(review, events)} />
    </section>
  );
}
function stepKey(s: Step) {
  const query = new URLSearchParams(s.href.split('?')[1]);
  return s.label + '-' + (query.get('highlightItem') ?? query.get('keeEvent'));
}
function ExperienceSteps({ steps }: { steps: Step[] }) {
  const [choice, select] = useKeeSelection('step');
  const current =
    steps.find((s) => stepKey(s) === choice) ??
    steps.find((s) => s.label === '重新判断') ??
    steps[0]!;
  return (
    <ol className="kee-story" aria-label="事情经过">
      {steps.map((s) => (
        <li key={stepKey(s)}>
          <Button
            type="text"
            className="kee-story-step"
            color={current === s ? 'primary' : 'default'}
            variant={current === s ? 'filled' : 'text'}
            aria-expanded={current === s}
            onClick={() => select(stepKey(s))}
          >
            <small>
              {
                {
                  原判断: '最初的提醒',
                  材料更正: '后来收到的更正',
                  重新判断: 'Kee 重新核对后',
                  采用办法: '你定下的做法',
                  后来应用: '下次遇到时'
                }[s.label]
              }
            </small>
            <strong>{s.title}</strong>
          </Button>
          {current === s && (
            <div className="kee-step-detail">
              {!steps.some((step) => step.title === s.body) && <p>{s.body}</p>}
              <Link to={s.href}>
                看这段对话 <ArrowUpRight aria-hidden />
              </Link>
              {s.at && <small>{new Date(s.at).toLocaleString()}</small>}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
export function OriginalPanorama() {
  const [zoom, setZoom] = useState(false);
  return (
    <section className="kee-panorama">
      <div className="kee-section-heading">
        <h2>
          <Picture aria-hidden />
          同一个 Kee 如何随经历改变
        </h2>
        <Button aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
          {zoom ? '适应宽度' : '原始尺寸'}
        </Button>
      </div>
      <div className="kee-panorama-scroll" tabIndex={0} aria-label="原长图，可滚动查看">
        <img
          data-zoom={zoom}
          src={panorama}
          width={1536}
          height={5377}
          alt="Kee 原设计长图，含五个系统、二十个子模块、六十项职责，以及一次经历对认识、方法和承诺的影响。"
        />
      </div>
    </section>
  );
}
