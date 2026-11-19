import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { KeeActivity, KeeEvent } from '@keeco/contracts';
import { eventRecords } from './homeRecords';
import { Observations } from './KeeActivityRecords';

const judgment: KeeEvent = {
  id: 'judgment',
  sessionId: 'session',
  sessionTitle: '展览',
  title: '开幕入口已调整',
  state: 'participated',
  occurredAt: '2026-01-12T09:00:00.000Z',
  evidence: []
};

it('keeps historical judgments and only counts deliveries that carry a receipt', () => {
  expect(eventRecords([judgment]).map((r) => r.kind)).toEqual(['judgment']);
  const deliveredAt = '2026-01-12T09:04:00.000Z';
  const rows = eventRecords([
    {
      ...judgment,
      delivery: {
        action: 'private-judgment',
        mode: 'self',
        executorId: 'kee',
        representedUserId: null,
        authorityId: 'membership',
        deliveredAt
      }
    }
  ]);
  expect(rows.map(({ kind, time }) => [kind, time])).toEqual([
    ['judgment', judgment.occurredAt],
    ['delivery', deliveredAt]
  ]);
});

it('uses the source user when showing a shared observation with no delivery receipt', () => {
  const row: KeeActivity = {
    attempt: 'attempt',
    eventId: judgment.id,
    sessionId: judgment.sessionId,
    title: judgment.title,
    state: judgment.state,
    observation: {
      subjectId: 'kee',
      representedUserId: 'owner',
      authorityKind: 'attention',
      authorityId: 'instruction',
      membershipRevision: null,
      observedAt: judgment.occurredAt
    }
  };
  const html = renderToStaticMarkup(<Observations rows={[row]} sourceUser="来源用户" />);
  expect(html).toContain('Kee 代表来源用户');
  expect(html).toContain('已形成判断，交付待核实');
  expect(html).not.toContain('Kee 代表你');
  expect(html).not.toContain('已交付判断');
});

it('keeps distinct keys when a paused failed event reports two blocked records', () => {
  const rows = eventRecords([
    {
      ...judgment,
      state: 'failed',
      summary: '交付失败，原因待核实',
      attention: {
        mode: 'active',
        revision: 'revision-1',
        observationMode: 'self',
        selfAvailable: false,
        paused: true
      }
    }
  ]);
  expect(rows.map((row) => row.kind)).toEqual(['blocked', 'blocked']);
  expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
});
