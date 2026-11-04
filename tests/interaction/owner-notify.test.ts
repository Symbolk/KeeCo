import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { RunRecord, RunStore, ExecutionBinding } from '@keeco/agent-runtime';
import type { BrowserPreRunFacts, PreRunCheckResult } from '@keeco/browser-use';
import {
  createInteractionNotifier,
  withTakeoverNotification,
  type InteractionNotifier,
  type NotificationSink
} from '../../apps/api/src/interaction-notify.js';
import type { InteractionIdentityDirectory } from '../../apps/api/src/interaction-compose.js';

/**
 * WP13 step 5 — owner notifications for long interaction tasks. Two signals
 * only: a takeover-grade pre-run refusal (a dead login needs a human) and a
 * reaped resource that landed in quarantine. Everything is best-effort AFTER
 * the primary outcome, and the takeover face fires exactly once per run
 * (拒绝会随每次 open 重复，通知不重复).
 */

function fakeAccountDirectory(world: {
  accounts?: Record<string, { userId: string; tenantId: string }>;
  users?: Record<string, string>;
  proofs?: Array<{ accountId: string; sessionId: string }>;
}): InteractionIdentityDirectory {
  const accounts = world.accounts ?? {};
  const users = world.users ?? {};
  const proofs = new Set(
    (world.proofs ?? []).map((proof) => `${proof.accountId}:${proof.sessionId}`)
  );
  return {
    kind: 'account',
    async subjectOfAuthentication(auth) {
      return proofs.has(`${auth.accountId}:${auth.sessionId}`) && accounts[auth.accountId]
        ? auth.accountId
        : null;
    },
    async subjectOfUser(userId) {
      const accountId = users[userId];
      return accountId && accounts[accountId] ? accountId : null;
    },
    async ownerContextOfSubject(accountId) {
      return accounts[accountId] ?? null;
    }
  };
}

const principalOf = (userId: string) => ({
  tenantId: 'tenant-a',
  workspaceId: 'workspace-a',
  subject: { kind: 'user' as const, id: userId },
  source: 'http-session' as const,
  delegatedBy: null
});

function runRecord(overrides: {
  principal?: RunRecord['input']['principal'];
  sessionContext?: RunRecord['input']['sessionContext'];
}): RunRecord {
  return {
    id: newEntityId(),
    tenantId: 'tenant-a',
    workspaceId: 'workspace-a',
    idempotencyKey: 'key',
    idempotencyDigest: 'digest',
    binding: { bindingId: 'binding-1' } as ExecutionBinding,
    authority: 'harness',
    status: 'running',
    input: {
      ...(overrides.principal === undefined ? {} : { principal: overrides.principal }),
      ...(overrides.sessionContext === undefined
        ? {}
        : { sessionContext: overrides.sessionContext }),
      prompt: 'browse',
      tools: []
    },
    output: null,
    failure: null,
    budget: { maxCalls: 10, maxAttemptsPerCall: null, runDeadlineMs: null },
    usage: { callsCreated: 0, attemptsCreated: 0 },
    leaseGeneration: 1,
    barrier: { active: false, reason: null, targetCheckpointId: null },
    driverState: null,
    driverVersion: 0,
    createdAt: new Date(Date.now() - 60_000),
    updatedAt: new Date()
  } as unknown as RunRecord;
}

const sessionContext = {
  sessionId: 'sess-notified',
  policyRevision: 1,
  digest: 'd',
  sourceInputSeq: 1,
  sections: []
} as NonNullable<RunRecord['input']['sessionContext']>;

function sinkRecording(): { sink: NotificationSink; sent: Array<Record<string, unknown>> } {
  const sent: Array<Record<string, unknown>> = [];
  return {
    sent,
    sink: {
      async create(input) {
        sent.push({ ...input });
        return {};
      }
    }
  };
}

const takeoverFailure: Extract<PreRunCheckResult, { ok: false }> = {
  ok: false,
  code: 'precondition_login_expired',
  message: 'the driving login is no longer valid — request a human takeover',
  recovery: 'takeover'
};

/** A run driven by an account-session proof that rechecks to acct-live. */
function proofRun(): RunRecord {
  return runRecord({
    principal: {
      ...principalOf('user-live'),
      accountAuthentication: {
        kind: 'account-session',
        accountId: 'acct-live',
        sessionId: 'sess-1'
      }
    } as RunRecord['input']['principal'],
    sessionContext
  });
}

const liveDirectory = fakeAccountDirectory({
  accounts: { 'acct-live': { userId: 'user-live', tenantId: 'tenant-a' } },
  users: { 'user-live': 'acct-live' },
  proofs: [{ accountId: 'acct-live', sessionId: 'sess-1' }]
});

function storeOf(runs: RunRecord[]): Pick<RunStore, 'getRun'> {
  const byId = new Map(runs.map((run) => [run.id, run]));
  return { getRun: async (runId) => byId.get(runId) ?? null };
}

describe('createInteractionNotifier.notifyTakeoverNeeded', () => {
  it('resolves the owner through the ledger (never a caller-supplied account) and routes to the session', async () => {
    const run = proofRun();
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([run])
    });
    await notifier.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      tenantId: 'tenant-a',
      userId: 'user-live',
      level: 'warning',
      actionRoute: `/session/${sessionContext.sessionId}`,
      actionLabel: '查看'
    });
    expect(String(sent[0]?.body)).toContain(run.id);
    expect(String(sent[0]?.body)).toContain(takeoverFailure.message);
    expect(String(sent[0]?.title)).toContain('接管');
  });

  it('falls back to the run id in the route when the run has no session context', async () => {
    const run = runRecord({
      principal: {
        ...principalOf('user-live'),
        accountAuthentication: {
          kind: 'account-session',
          accountId: 'acct-live',
          sessionId: 'sess-1'
        }
      } as RunRecord['input']['principal']
    });
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([run])
    });
    await notifier.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure });
    expect(sent[0]?.actionRoute).toBe(`/session/${run.id}`);
  });

  it('is silent for a missing run, an unresolvable principal or an unknown owner', async () => {
    const orphan = runRecord({ principal: principalOf('user-ghost') });
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([orphan])
    });
    await notifier.notifyTakeoverNeeded({ runId: newEntityId(), failure: takeoverFailure });
    await notifier.notifyTakeoverNeeded({ runId: orphan.id, failure: takeoverFailure });
    // The account resolves but has NO owner context (the compat conversion
    // fails) — still silent.
    const run = proofRun();
    const divergent: InteractionIdentityDirectory = {
      kind: 'account',
      subjectOfAuthentication: async () => 'acct-live',
      subjectOfUser: async () => null,
      ownerContextOfSubject: async () => null
    };
    const notifierNoOwner = createInteractionNotifier({
      sink,
      directory: divergent,
      runStore: storeOf([run])
    });
    await notifierNoOwner.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure });
    expect(sent).toHaveLength(0);
  });

  it('a throwing sink stays silent — notification is best-effort, never a second failure', async () => {
    const run = proofRun();
    const notifier = createInteractionNotifier({
      sink: {
        async create() {
          throw new Error('notification transport down');
        }
      },
      directory: liveDirectory,
      runStore: storeOf([run])
    });
    await expect(
      notifier.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure })
    ).resolves.toBeUndefined();
  });

  it('fires exactly once per run — the repeated refusal does not repeat the notification', async () => {
    const run = proofRun();
    const other = proofRun();
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([run, other])
    });
    await notifier.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure });
    await notifier.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure });
    await notifier.notifyTakeoverNeeded({ runId: run.id, failure: takeoverFailure });
    expect(sent).toHaveLength(1);
    // A different run is a different debounce slot.
    await notifier.notifyTakeoverNeeded({ runId: other.id, failure: takeoverFailure });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.userId).toBe('user-live');
  });

  it('the debounce map is bounded: the oldest run slot is evicted after 1024 more', async () => {
    const first = proofRun();
    const fillers = Array.from({ length: 1024 }, () =>
      // Unresolvable principals: each call still takes a debounce slot but
      // resolves no owner, keeping the sweep cheap.
      runRecord({ principal: principalOf(`user-ghost-${newEntityId()}`) })
    );
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([first, ...fillers])
    });
    await notifier.notifyTakeoverNeeded({ runId: first.id, failure: takeoverFailure });
    for (const filler of fillers) {
      await notifier.notifyTakeoverNeeded({ runId: filler.id, failure: takeoverFailure });
    }
    expect(sent).toHaveLength(1); // only `first` ever resolved an owner
    await notifier.notifyTakeoverNeeded({ runId: first.id, failure: takeoverFailure });
    expect(sent).toHaveLength(2); // its slot was evicted — it may notify again
  });
});

describe('createInteractionNotifier.notifyQuarantined', () => {
  it('tells the resource owner a reaped resource landed in quarantine with its leftovers', async () => {
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([])
    });
    await notifier.notifyQuarantined({
      ownerSubjectId: 'acct-live',
      resourceId: 'res-9',
      leftovers: [
        { kind: 'profile', ref: 'prof-1' },
        { kind: 'window', ref: 'win-2' }
      ]
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      tenantId: 'tenant-a',
      userId: 'user-live',
      level: 'error',
      actionRoute: '/session'
    });
    expect(String(sent[0]?.body)).toContain('res-9');
    expect(String(sent[0]?.body)).toContain('prof-1, win-2');
  });

  it('an unknown owner or throwing sink stays silent', async () => {
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([])
    });
    await notifier.notifyQuarantined({
      ownerSubjectId: 'acct-unknown',
      resourceId: 'res-9',
      leftovers: [{ kind: 'profile', ref: 'p' }]
    });
    expect(sent).toHaveLength(0);
    const throwing = createInteractionNotifier({
      sink: {
        async create() {
          throw new Error('down');
        }
      },
      directory: liveDirectory,
      runStore: storeOf([])
    });
    await expect(
      throwing.notifyQuarantined({
        ownerSubjectId: 'acct-live',
        resourceId: 'res-9',
        leftovers: []
      })
    ).resolves.toBeUndefined();
  });
});

describe('withTakeoverNotification (facts wrapper)', () => {
  const okAuthority: PreRunCheckResult = { ok: true };
  const reconfigureFailure: Extract<PreRunCheckResult, { ok: false }> = {
    ok: false,
    code: 'precondition_authorization_revoked',
    message: 'revoked',
    recovery: 'reconfigure'
  };

  function countingNotifier(verdicts: Partial<Record<string, number>>): {
    notifier: InteractionNotifier;
    calls: string[];
  } {
    const calls: string[] = [];
    return {
      calls,
      notifier: {
        async notifyTakeoverNeeded({ runId }) {
          calls.push(runId);
          verdicts[runId] = (verdicts[runId] ?? 0) + 1;
        },
        async notifyQuarantined() {
          throw new Error('not under test');
        }
      }
    };
  }

  it('delegates every takeover verdict to the notifier and returns the verdict unchanged', async () => {
    const { notifier, calls } = countingNotifier({});
    const facts: BrowserPreRunFacts = {
      nodeOnline: async () => okAuthority,
      runAuthority: async () => takeoverFailure,
      runBudget: async () => okAuthority
    };
    const wrapped = withTakeoverNotification(facts, notifier);
    expect(await wrapped.runAuthority('run-1')).toEqual(takeoverFailure);
    await wrapped.runAuthority('run-1');
    await wrapped.runAuthority('run-1');
    // The wrapper DELEGATES; the once-per-run debounce is the notifier's own
    // contract (composed behavior asserted below).
    expect(calls).toEqual(['run-1', 'run-1', 'run-1']);
    // The other checks pass through untouched.
    expect(await wrapped.nodeOnline('n')).toEqual({ ok: true });
    expect(await wrapped.runBudget('run-1')).toEqual({ ok: true });
  });

  it('composed with the real notifier: a repeating takeover refusal sends exactly one notification', async () => {
    const run = proofRun();
    const { sink, sent } = sinkRecording();
    const notifier = createInteractionNotifier({
      sink,
      directory: liveDirectory,
      runStore: storeOf([run])
    });
    const wrapped = withTakeoverNotification(
      {
        nodeOnline: async () => okAuthority,
        runAuthority: async (runId) => (runId === run.id ? takeoverFailure : okAuthority),
        runBudget: async () => okAuthority
      },
      notifier
    );
    for (let i = 0; i < 3; i += 1) {
      expect(await wrapped.runAuthority(run.id)).toEqual(takeoverFailure);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: 'user-live', level: 'warning' });
  });

  it('does not notify for ok or reconfigure verdicts — only takeover is a human-action signal', async () => {
    const { notifier, calls } = countingNotifier({});
    const wrappedOk = withTakeoverNotification(
      {
        nodeOnline: async () => okAuthority,
        runAuthority: async () => okAuthority,
        runBudget: async () => okAuthority
      },
      notifier
    );
    expect(await wrappedOk.runAuthority('run-1')).toEqual({ ok: true });
    const wrappedReconfigure = withTakeoverNotification(
      {
        nodeOnline: async () => okAuthority,
        runAuthority: async () => reconfigureFailure,
        runBudget: async () => okAuthority
      },
      notifier
    );
    expect(await wrappedReconfigure.runAuthority('run-1')).toEqual(reconfigureFailure);
    expect(calls).toEqual([]);
  });

  it('a throwing notifier cannot break the gate verdict (best-effort only)', async () => {
    const wrapped = withTakeoverNotification(
      {
        nodeOnline: async () => okAuthority,
        runAuthority: async () => takeoverFailure,
        runBudget: async () => okAuthority
      },
      {
        notifyTakeoverNeeded: async () => {
          throw new Error('notify pipeline exploded');
        },
        notifyQuarantined: async () => undefined
      }
    );
    await expect(wrapped.runAuthority('run-1')).resolves.toEqual(takeoverFailure);
  });
});
