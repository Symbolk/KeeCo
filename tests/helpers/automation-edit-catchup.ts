import { expect } from 'vitest';
import type { AutomationActor, AutomationStore, TaskCommand } from '@keeco/automation';

export async function checkCatchupEdit(
  store: AutomationStore,
  actor: AutomationActor,
  advance: (instant: string) => void
) {
  advance('2026-10-01T00:00:00Z');
  const task = await store.write(actor, {
    name: 'Daily',
    prompt: 'A',
    agentId: 'first',
    enabled: true,
    schedule: { kind: 'daily', time: '09:00', timezone: 'Asia/Shanghai' }
  });
  advance('2026-10-03T01:00:00Z');
  await store.materializeDue(); // Oct 1 already has its own run snapshot.
  const edit: TaskCommand = {
    prompt: 'B',
    agentId: 'second',
    permission: 'auto_approve',
    patchFields: ['prompt', 'agentId', 'permission'],
    idempotencyKey: 'edit-B'
  };
  await store.write(actor, edit, task.id);
  await store.write(actor, edit, task.id);
  // Multiple edits inside the same daily interval must keep its oldest definition.
  await store.write(actor, { prompt: 'C', patchFields: ['prompt'] }, task.id);
  advance('2026-10-05T01:00:00Z');
  await store.write(actor, { prompt: 'D', patchFields: ['prompt'] }, task.id);
  advance('2026-10-06T01:00:00Z');
  for (let i = 0; i < 5; i++) expect(await store.materializeDue()).toBe(1);
  expect(await store.materializeDue()).toBe(0);
  const runs = [];
  for (let i = 0; i < 6; i++) {
    const work = await store.claim();
    expect(work).toBeTruthy();
    runs.push([
      work!.run.scheduledAt,
      work!.input.prompt,
      work!.input.agentId,
      work!.input.permission
    ]);
  }
  expect(runs.sort()).toEqual([
    ['2026-10-01T01:00:00.000Z', 'A', 'first', 'request_approval'],
    ['2026-10-02T01:00:00.000Z', 'A', 'first', 'request_approval'],
    ['2026-10-03T01:00:00.000Z', 'A', 'first', 'request_approval'],
    ['2026-10-04T01:00:00.000Z', 'C', 'second', 'auto_approve'],
    ['2026-10-05T01:00:00.000Z', 'C', 'second', 'auto_approve'],
    ['2026-10-06T01:00:00.000Z', 'D', 'second', 'auto_approve']
  ]);
}

export async function checkOnceZoneEdit(
  store: AutomationStore,
  actor: AutomationActor,
  advance: (instant: string) => void
) {
  advance('2026-10-01T00:00:00Z');
  const runAt = '2026-10-01T01:00:00.000Z';
  const task = await store.write(actor, {
    name: 'Once',
    prompt: 'Run',
    agentId: 'first',
    enabled: true,
    schedule: { kind: 'once', runAt, timezone: 'UTC' }
  });
  advance('2026-10-02T00:00:00Z');
  const edited = await store.write(
    actor,
    {
      schedule: { kind: 'once', runAt: '2026-10-01T09:00:00+08:00', timezone: 'Asia/Shanghai' },
      patchFields: ['schedule']
    },
    task.id
  );
  expect(edited).toMatchObject({
    enabled: true,
    nextDueAt: runAt,
    schedule: { timezone: 'Asia/Shanghai' }
  });
  expect(await store.materializeDue()).toBe(1);
  expect(await store.materializeDue()).toBe(0);
  expect(await store.get(actor, task.id)).toMatchObject({ enabled: false, nextDueAt: null });
  await store.write(actor, { name: 'Edited after firing', patchFields: ['name'] }, task.id);
  expect((await store.listRuns(actor, task.id)).map((r) => [r.status, r.scheduledAt])).toEqual([
    ['pending', runAt]
  ]);
  await store.setEnabled(actor, task.id, false);
  expect((await store.listRuns(actor, task.id))[0]?.status).toBe('skipped');
}

export async function checkRescheduleAfterEdit(
  store: AutomationStore,
  actor: AutomationActor,
  advance: (instant: string) => void
) {
  advance('2026-10-01T00:00:00Z');
  const task = await store.write(actor, {
    name: 'Daily',
    prompt: 'Old',
    agentId: 'first',
    enabled: true,
    schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' }
  });
  advance('2026-10-03T12:00:00Z');
  await store.write(actor, { prompt: 'New', patchFields: ['prompt'] }, task.id);
  await store.write(
    actor,
    { schedule: { kind: 'daily', time: '14:00', timezone: 'UTC' }, patchFields: ['schedule'] },
    task.id
  );
  advance('2026-10-03T14:00:00Z');
  expect(await store.materializeDue()).toBe(1);
  expect(await store.claim()).toMatchObject({
    input: { prompt: 'New' },
    run: { scheduledAt: '2026-10-03T14:00:00.000Z' }
  });
}
