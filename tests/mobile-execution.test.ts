import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { LocalTrustedTarget, type ExecutionTarget, type ModelClient } from '@keeco/agent-runtime';
import type { SqliteDriverPort } from '@keeco/storage/driver';

import { openMobileExecution } from '../apps/mobile/host/execution.js';
import { openMobileRunLedger } from '../apps/mobile/host/run-ledger.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M2 device-local execution adaptation (A05 host side, design E/07).
 *
 * R11's software half: a mobile host runs the SAME durable ledger it opened in
 * `run-ledger.ts` through the ONE execution authority (`AgentRunService`), and
 * a run accepted before the process died is finished by the next instance over
 * the same file. Mid-flight dead-lease takeover is A04's own assertion surface
 * (`personal-local-recovery-execution.test.ts`, H26/R23) and is deliberately
 * not duplicated here; this file proves the adaptation:
 *
 * 1. construction refuses a target list without `model.generate` — a lane that
 *    could only manufacture failed runs is never opened;
 * 2. submit → stop/kill (driver closed) → reopen → pass → the same durable Run
 *    succeeds exactly once, with the model request made only by the second
 *    instance;
 * 3. the pass reports phases honestly and `stop()` waits it out;
 * 4. capabilities stay narrower than the desktop runtime.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

const scope = { tenantId: 'tenant-mobile', workspaceId: 'ws-mobile' } as const;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 5_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await wait(5);
  }
  throw new Error('condition not met before the deadline');
}

function fakeModel(label: string): { model: ModelClient; requests: () => number } {
  let count = 0;
  return {
    model: {
      id: `mobile-model-${label}`,
      async generate() {
        count += 1;
        return { content: `mobile-${label}-result`, toolCalls: [] };
      }
    },
    requests: () => count
  };
}

/** A target that claims no model capability at all. */
const nonModelTarget: ExecutionTarget = {
  id: 'mobile-no-model',
  kind: 'local-trusted',
  trusted: true,
  canExecute: () => false,
  describeCapability: () => null,
  execute: async () => {
    throw new Error('the non-model target must never be dispatched');
  }
};

interface OpenedHost {
  readonly directory: string;
  readonly path: string;
  readonly database: DatabaseSync;
  readonly driver: SqliteDriverPort;
}

async function openHost(directory?: string): Promise<OpenedHost> {
  const base = directory ?? (await mkdtemp(join(tmpdir(), 'keeco-mobile-exec-')));
  const path = join(base, 'keeco.sqlite3');
  const database = new DatabaseSync(path);
  const driver = await MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
  return { directory: base, path, database, driver };
}

async function closeHost(host: OpenedHost): Promise<void> {
  await host.driver.close();
  await rm(host.directory, { recursive: true, force: true });
}

describe('execution: mobile M2 executor over the device ledger', () => {
  it('refuses to open a lane no target can execute', async () => {
    const host = await openHost();
    try {
      const ports = await openMobileRunLedger(host.driver, { prepareSessions: async () => {} });
      expect(() =>
        openMobileExecution({
          ports,
          authority: 'personal-local',
          scope,
          targets: [nonModelTarget]
        })
      ).toThrow(/mobile_execution_requires_model_target/u);
      expect(() => openMobileExecution({} as Parameters<typeof openMobileExecution>[0])).toThrow(
        TypeError
      );
    } finally {
      await closeHost(host);
    }
  });

  it('finishes a run accepted before the process died, exactly once, from the same file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-exec-'));
    // ---- first process: accept the Run, then die before any dispatch ----
    const first = await openHost(directory);
    let runId = '';
    let firstRequests: number;
    try {
      const ports = await openMobileRunLedger(first.driver, {
        prepareSessions: async () => {}
      });
      const firstModel = fakeModel('first');
      const execution = openMobileExecution({
        ports,
        authority: 'personal-local',
        scope,
        targets: [new LocalTrustedTarget(firstModel.model, [], 'mobile-model')]
      });
      const submitted = await execution.submit({
        idempotencyKey: 'mobile-m2',
        prompt: 'hello',
        tools: []
      });
      if (submitted.outcome !== 'created')
        throw new Error(`expected created, got ${submitted.outcome}`);
      runId = submitted.run.id;
      // Accepted, not executed: the model request belongs to the next process.
      expect(firstModel.requests()).toBe(0);
      expect((await ports.store.getRun(runId))?.status).not.toBe('succeeded');
      firstRequests = firstModel.requests();
    } finally {
      // No stop(): simulate the process dying with only durable facts behind.
      await first.driver.close();
    }
    expect(firstRequests).toBe(0);

    // ---- second process: same owner file, new executor instance ----
    const second = await openHost(directory);
    try {
      const ports = await openMobileRunLedger(second.driver, { prepareSessions: async () => {} });
      const secondModel = fakeModel('second');
      const execution = openMobileExecution({
        ports,
        authority: 'personal-local',
        scope,
        targets: [new LocalTrustedTarget(secondModel.model, [], 'mobile-model')]
      });
      execution.kick();
      await until(async () => (await ports.store.getRun(runId))?.status === 'succeeded');
      const run = await ports.store.getRun(runId);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toContain('mobile-second-result');
      // Exactly one model request across both lifetimes — no replay.
      expect(secondModel.requests()).toBe(1);
      expect(await ports.store.listActiveRunIds(10)).toEqual([]);
    } finally {
      await closeHost(second);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reports capabilities honestly and stops its timer', async () => {
    const host = await openHost();
    try {
      const ports = await openMobileRunLedger(host.driver, { prepareSessions: async () => {} });
      const model = fakeModel('caps');
      const execution = openMobileExecution({
        ports,
        authority: 'personal-local',
        scope,
        targets: [new LocalTrustedTarget(model.model, [], 'mobile-model')],
        intervalMs: 60_000
      });
      expect(execution.capabilities()).toEqual({
        localExecution: true,
        targets: 1,
        backgroundResidency: false,
        pluginShell: false,
        executionRequiresTarget: true
      });
      // start is idempotent; stop drains; a late kick is a no-op.
      execution.start();
      execution.start();
      await execution.stop();
      execution.kick();
      expect(model.requests()).toBe(0);
    } finally {
      await closeHost(host);
    }
  });
});
