import { expect, it } from 'vitest';
import { boundedNativeEventPage } from '../apps/mobile/host/native-event-page.js';
import { validateTrustedSettlement } from '../apps/mobile/src/trusted-abi.js';

it('pages large durable turns under the native budget without losing contents or advancing unseen cursors', async () => {
  const events = Array.from({ length: 50 }, (_, index) => ({
    seq: String(index),
    payload: {
      entries: Array.from({ length: 150 }, (_, n) => ({ n, text: '真实工具内容'.repeat(30) }))
    }
  }));
  const received: typeof events = [];
  let after = -1;
  while (after < events.length - 1) {
    const page = await boundedNativeEventPage({
      events: events.slice(after + 1),
      cursor: '49',
      previews: [],
      afterPreview: 0,
      previewPending: false,
      previewsTruncated: false,
      resyncRequired: false,
      policyRevision: 1,
      cursorAt: async (seq) => String(seq)
    });
    expect(
      validateTrustedSettlement({
        kind: 'completion',
        callId: 'x'.repeat(128),
        ok: true,
        result: page
      }).ok
    ).toBe(true);
    received.push(...page.events);
    expect(Number(page.cursor)).toBe(Number(page.events.at(-1)!.seq));
    after = Number(page.cursor);
  }
  expect(received).toEqual(events);
});

it('keeps a complete legal large event for the shared transfer owner without advancing past it', async () => {
  const event = { seq: '1', text: '字'.repeat(100000) };
  const page = await boundedNativeEventPage({
    events: [event, { seq: '2', text: '后续回复' }],
    cursor: '2',
    previews: [],
    afterPreview: 0,
    previewPending: false,
    previewsTruncated: false,
    resyncRequired: false,
    policyRevision: 1,
    cursorAt: async (seq) => String(seq)
  });
  expect(page.events).toEqual([event]);
  expect(page.cursor).toBe('1');
  expect(page.eventsPending).toBe(true);
});

it('does not acknowledge data beyond the independent logical JSON budget', async () => {
  await expect(
    boundedNativeEventPage({
      events: [{ seq: '1', text: '字'.repeat(3_000_000) }],
      cursor: '1',
      previews: [],
      afterPreview: 0,
      previewPending: false,
      previewsTruncated: false,
      resyncRequired: false,
      policyRevision: 1,
      cursorAt: async (seq) => String(seq)
    })
  ).rejects.toThrow('session_event_exceeds_native_transport_budget');
});
