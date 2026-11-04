import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  AgentRunService,
  InMemoryRunStore,
  buildExecutionBinding,
  type ExecutionPrincipal
} from '@keeco/agent-runtime';
import { BoundSessionEntry, createAgentRunSessionExecutionPort } from '@keeco/execution-plane';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  SessionService
} from '@keeco/session';

it('preserves owner evidence through the actual execution-entry and shared session admission', async () => {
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
  const idempotencyKey = 'isolated-entry-owner';
  await expect(
    entry.submit({
      sourceId: newEntityId(),
      binding,
      submission: { idempotencyKey, prompt: 'Isolated authority propagation', tools: [] }
    })
  ).rejects.toThrow('session_entry_pending');
  expect(observed).toEqual(principal);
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
