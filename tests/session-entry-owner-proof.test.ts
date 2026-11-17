import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  AgentRunService,
  InMemoryRunStore,
  buildExecutionBinding,
  type RunRecord,
  type ExecutionPrincipal
} from '@keeco/agent-runtime';
import { BoundSessionEntry, createAgentRunSessionExecutionPort } from '@keeco/execution-plane';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  SessionService,
  type SessionInputRecord
} from '@keeco/session';

function fixture() {
  const principal: ExecutionPrincipal = {
    tenantId: newEntityId(),
    workspaceId: 'isolated',
    subject: { kind: 'user', id: newEntityId() },
    source: 'trusted-local',
    delegatedBy: null,
    localOwnerAuthentication: {
      kind: 'local-owner',
      ownerId: newEntityId(),
      deviceId: newEntityId(),
      proof: { kind: 'loopback', channel: 'loopback', verifiedAt: new Date().toISOString() }
    }
  };
  const binding = buildExecutionBinding({
    principal,
    agent: null,
    model: null,
    tools: [],
    skills: [],
    budget: { maxCalls: 5, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
    targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
    compilerVersion: 'execution-binding-compiler/v1'
  });
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core),
    admission = new InMemorySessionAdmission(core),
    ledger = new InMemoryRunStore();
  let observed: ExecutionPrincipal | null | undefined;
  const runs = new AgentRunService({
    store: ledger,
    targets: [],
    authority: 'isolated',
    scope: principal,
    workerId: 'isolated',
    resolver: {
      async resolveForSubmission(input) {
        observed = input.principal;
        return { ok: true, binding };
      }
    }
  });
  const execution = createAgentRunSessionExecutionPort({
    runs,
    runStore: ledger,
    workspaceId: principal.workspaceId,
    nativeTools: [],
    session: { store, admission }
  });
  const sessions = new SessionService({ store, admission, execution });
  const entry = new BoundSessionEntry({ sessions, store, admission, ledger, questions: store });
  return { entry, principal, binding, admission, store, ledger, observed: () => observed };
}

it('preserves owner evidence through the actual execution-entry and shared session admission', async () => {
  const { entry, principal, binding, admission, observed } = fixture();
  const idempotencyKey = 'isolated-entry-owner';
  await expect(
    entry.submit({
      sourceId: newEntityId(),
      binding,
      submission: { idempotencyKey, prompt: 'Isolated authority propagation', tools: [] }
    })
  ).rejects.toThrow('session_entry_pending');
  expect(observed()).toEqual(principal);
  const receipt = await admission.getSubmission(
    principal.tenantId,
    'execution-entry',
    idempotencyKey
  );
  expect(receipt?.status).toBe('accepted');
  if (!receipt?.sessionId || !receipt.inputId) throw new Error('Missing durable entry input');
  const saved = await admission.getInput(principal, receipt.sessionId, receipt.inputId);
  expect(saved?.authorityCeiling).toMatchObject({
    localOwnerAuthentication: principal.localOwnerAuthentication
  });
});

it('counts receipts only from the scheduled entry and its admitted continuations', async () => {
  const { entry, principal, ledger, admission } = fixture();
  const sessionId = await entry.open({
    ...principal,
    ownerUserId: principal.subject.id,
    sourceId: newEntityId(),
    title: 'Scheduled task'
  });
  const makeRun = (id: string) =>
    ({
      id,
      tenantId: principal.tenantId,
      idempotencyKey: `session-input:${id}-input`,
      status: 'succeeded',
      input: { sessionContext: { sessionId } }
    }) as RunRecord;
  const root = makeRun('scheduled'),
    manual = makeRun('manual'),
    answer = makeRun('answer'),
    next = makeRun('next');
  const runs = [root, manual, answer, next];
  vi.spyOn(ledger, 'getRun').mockImplementation(
    async (id) => runs.find((r) => r.id === id) ?? null
  );
  const receipts = new Set([manual.id]);
  const results = vi.fn(async (id: string) =>
    receipts.has(id)
      ? [{ tool: 'report.save', callId: 'call', arguments: {}, value: {}, recordedAt: new Date() }]
      : []
  );
  Object.assign(ledger, { listNativeToolResults: results });
  const input = (run: RunRecord, inputSeq: number, parent?: RunRecord) =>
    ({
      id: run.id + '-input',
      inputSeq,
      sessionId,
      tenantId: principal.tenantId,
      actorType: parent ? 'service' : 'human',
      actorId: parent ? 'delegation' : principal.subject.id,
      authorityCeiling: parent ? { continuationRunId: parent.id } : null,
      status: 'processed',
      claim: { claimedByRun: run.id }
    }) as SessionInputRecord;
  const inputs = [input(root, 1), input(manual, 2), input(answer, 3, root), input(next, 4, answer)];
  vi.spyOn(admission, 'listInputs').mockResolvedValue(inputs);
  const required = [['report.save']];
  await expect(entry.outcome(root, required)).resolves.toEqual({
    status: 'failed',
    reason: 'automation_resource_not_executed'
  });
  expect(results.mock.calls.map(([id]) => id)).toEqual([root.id, answer.id, next.id]);
  receipts.add(next.id);
  // An unrelated user turn still waiting to execute cannot hold the occurrence open.
  inputs.push({ ...input(manual, 5), id: 'new-turn', status: 'queued', claim: null });
  await expect(entry.outcome(root, required)).resolves.toEqual({ status: 'succeeded' });
  inputs[3] = { ...inputs[3]!, status: 'queued', claim: null };
  await expect(entry.outcome(root, required)).resolves.toEqual({ status: 'running' });
});
