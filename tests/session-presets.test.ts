import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  buildExecutionBinding,
  executionValueDigest,
  isBindingIntact,
  modelSemanticDigest,
  type AgentRunService,
  type ExecutionBinding,
  type ExecutionPrincipal,
  type RunRecord
} from '@keeco/agent-runtime';
import { createAgentRunSessionExecutionPort } from '@keeco/execution-plane';
import {
  nativeSessionPresets,
  recordedSessionPreset,
  type SessionInputRecord
} from '@keeco/plugins/sessions';
import type { SessionPresetId } from '@keeco/contracts';

const principal: ExecutionPrincipal = {
  tenantId: newEntityId(),
  workspaceId: 'isolated',
  subject: { kind: 'user', id: newEntityId() },
  source: 'http-session',
  delegatedBy: null
};
const request = {
  idempotencyKey: 'preset',
  kind: 'advance' as const,
  prompt: 'inspect',
  plugins: [],
  actor: { type: 'human' as const, id: principal.subject.id, authorityCeiling: principal },
  sessionId: newEntityId()
};
const hostTools = [
  'tools.load',
  'project.files.read',
  'project.git.diff',
  'project.files.edit',
  'project.process.run',
  'browser.open',
  'session.delegate'
];
function host() {
  let target: RunRecord | null = null;
  const prepare = vi.fn<AgentRunService['prepareSessionExecution']>(async (submit, context) => ({
    outcome: 'resolved',
    binding:
      context.existingBinding ??
      buildExecutionBinding({
        principal,
        agent: null,
        model: null,
        tools: (submit.tools ?? []).map((capability) => ({
          capability,
          capabilityVersion: '1.0.0',
          plugin: null,
          operations: []
        })),
        skills: [],
        budget: { maxCalls: 5, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 },
        targetRequirements: { deploymentTarget: null, networkPolicy: null, sandboxProvider: null },
        compilerVersion: 'execution-binding-compiler/v1'
      })
  }));
  const plugins = vi.fn(async () => []);
  const port = createAgentRunSessionExecutionPort({
    runs: { prepareSessionExecution: prepare } as unknown as AgentRunService,
    workspaceId: principal.workspaceId,
    nativeTools: hostTools,
    defaultSessionPlugins: plugins,
    messages: {
      reconcile: async () => {},
      getMessage: async () => null,
      getCall: async () => null,
      recoverableEffects: async () => true
    },
    runStore: { getRun: async () => target, revalidateSessionRun: async () => ({ ok: true }) }
  });
  return {
    port,
    prepare,
    plugins,
    setTarget(binding: ExecutionBinding) {
      target = {
        id: newEntityId(),
        tenantId: principal.tenantId,
        binding,
        status: 'failed',
        barrier: { active: false },
        workspaceId: principal.workspaceId,
        input: { principal, sessionContext: { sessionId: request.sessionId } }
      } as RunRecord;
      return target.id;
    }
  };
}
it.each<[SessionPresetId, string[]]>([
  ['code-review', ['tools.load', 'project.files.read', 'project.git.diff']],
  ['development', hostTools.slice(0, 5)],
  ['web-development', hostTools.slice(0, 6)],
  ['standard', hostTools]
])('resolves %s against the host and pins only admitted initial tools', async (id, expected) => {
  const { port, prepare, plugins } = host();
  const result = await port.preflight({
    ...request,
    executionOptions: { preset: id, taskMode: 'plan' }
  });
  expect(result).toMatchObject({
    ok: true,
    executionBinding: {
      sessionPreset: { id, revision: executionValueDigest(nativeSessionPresets[id]) }
    }
  });
  if (!result.ok) throw new Error(result.reason);
  const binding = result.executionBinding as ExecutionBinding;
  expect(isBindingIntact(binding)).toBe(true);
  expect(binding.tools.map((t) => t.capability).sort()).toEqual([...expected].sort());
  expect(binding.sessionPreset!.initialTools).toEqual(
    nativeSessionPresets[id].initialTools.filter((t) => hostTools.includes(t))
  );
  expect(prepare.mock.calls[0]![0]).not.toHaveProperty('preset');
  expect(prepare.mock.calls[0]![1].includeConnectionTools).toBe(id === 'standard');
  expect(plugins.mock.calls).toHaveLength(id === 'standard' ? 1 : 0);
});
it('preserves the binding on a steer and refuses to widen the running task', async () => {
  const { port, prepare, setTarget } = host();
  const accepted = await port.preflight({
    ...request,
    executionOptions: { preset: 'code-review' }
  });
  if (!accepted.ok) throw new Error(accepted.reason);
  const binding = accepted.executionBinding as ExecutionBinding;
  const steer = { ...request, kind: 'steer' as const, targetRunId: setTarget(binding) };
  expect(await port.preflight(steer)).toMatchObject({
    ok: true,
    executionBinding: { closureDigest: binding.closureDigest }
  });
  const retry = { ...request, retryRunId: steer.targetRunId };
  expect(await port.preflight(retry)).toMatchObject({
    ok: true,
    executionBinding: { closureDigest: binding.closureDigest }
  });
  prepare.mockClear();
  expect(
    await port.preflight({ ...steer, executionOptions: { preset: 'development' } })
  ).toMatchObject({ ok: false });
  expect(prepare).not.toHaveBeenCalled();
});
it('refuses additional plugin grants outside a restricted preset before resolving tools', async () => {
  const { port, prepare } = host();
  const extra = { installationId: newEntityId(), controlVersion: 1, operations: ['write'] };
  expect(
    await port.preflight({
      ...request,
      plugins: [extra],
      executionOptions: { preset: 'code-review' }
    })
  ).toMatchObject({ ok: false });
  expect(prepare).not.toHaveBeenCalled();
});
it('does not reuse a target run plugin binding for a queued selection without plugins', async () => {
  const { port, prepare, setTarget } = host();
  const accepted = await port.preflight(request);
  if (!accepted.ok) throw new Error(accepted.reason);

  // The target is a prior (settled) run that selected the Cordis plugin. The
  // queue admission below clears plugin selection for its own turn.
  const priorBinding = {
    ...(accepted.executionBinding as ExecutionBinding),
    tools: [
      {
        capability: 'cordis.previous-plugin',
        capabilityVersion: '1',
        plugin: null,
        operations: ['read']
      }
    ]
  } as ExecutionBinding;
  const targetRunId = setTarget(priorBinding);
  prepare.mockClear();

  const queued = await port.preflight({
    ...request,
    kind: 'queue',
    targetRunId,
    plugins: []
  });
  if (!queued.ok) throw new Error(queued.reason);

  expect(prepare.mock.calls[0]?.[0]?.tools).not.toContain('cordis.previous-plugin');
  expect(prepare.mock.calls[0]?.[1]).not.toHaveProperty('existingBinding');
  expect(prepare.mock.calls[0]?.[1]?.includeConnectionTools).toBe(false);
  const queuedBinding = queued.executionBinding as ExecutionBinding;
  expect(queuedBinding.tools.map((tool) => tool.capability)).not.toContain(
    'cordis.previous-plugin'
  );
  // The target run still pins the capability preset.
  expect(queuedBinding.sessionPreset?.id).toBe('standard');
});
it('keeps a restricted preset ceiling for a queued selection that clears plugins', async () => {
  const route = {
    identifier: 'personal/review-model',
    modelCatalogId: null,
    routeId: null,
    providerId: newEntityId(),
    routeProtocol: 'openai.chat',
    upstreamModelId: 'review-model',
    providerBaseUrl: 'https://provider.example/v1'
  };
  const { port, prepare, setTarget } = host();
  const accepted = await port.preflight({
    ...request,
    executionOptions: { preset: 'code-review' }
  });
  if (!accepted.ok) throw new Error(accepted.reason);
  const targetRunId = setTarget({
    ...(accepted.executionBinding as ExecutionBinding),
    model: { ...route, semanticDigest: modelSemanticDigest(route) }
  });
  prepare.mockClear();

  const queued = await port.preflight({
    ...request,
    kind: 'queue',
    targetRunId,
    plugins: []
  });
  if (!queued.ok) throw new Error(queued.reason);

  const submitted = prepare.mock.calls[0]?.[0];
  expect(submitted?.tools).not.toContain('project.files.edit');
  expect(submitted?.tools).not.toContain('project.process.run');
  expect(submitted?.modelPreference).toBe('personal/review-model');
  expect(prepare.mock.calls[0]?.[1]?.includeConnectionTools).toBe(false);
  expect(prepare.mock.calls[0]?.[1]).not.toHaveProperty('existingBinding');
  const queuedBinding = queued.executionBinding as ExecutionBinding;
  expect(queuedBinding.sessionPreset?.id).toBe('code-review');
  expect(queuedBinding.tools.map((tool) => tool.capability)).not.toContain('project.files.edit');
});
it('restores a member’s latest visible selection across intervening inputs and handles legacy sessions', async () => {
  const row = (inputSeq: number, id?: SessionPresetId, patch: Partial<SessionInputRecord> = {}) =>
    ({
      inputSeq,
      kind: 'advance',
      status: 'processed',
      actorType: 'human',
      actorId: principal.subject.id,
      authorityCeiling: { executionBinding: id ? { sessionPreset: { id } } : {} },
      ...patch
    }) as SessionInputRecord;
  const rows = [
    row(1, 'code-review'),
    row(2, 'development', { status: 'withdrawn' }),
    row(3, 'development', { actorId: newEntityId() })
  ];
  const session = { id: request.sessionId, tenantId: principal.tenantId, nextInputSeq: 4 };
  const admission = {
    listInputs: vi.fn(
      async (_scope: unknown, _id: string, q?: { afterSeq?: number; limit?: number }) =>
        rows.filter((r) => r.inputSeq > (q?.afterSeq ?? 0)).slice(0, q?.limit)
    )
  };
  expect(await recordedSessionPreset(admission, session, principal.subject.id, 1)).toBe(
    'code-review'
  );
  expect(await recordedSessionPreset(admission, session, principal.subject.id, 2)).toBe('standard');
  rows.push(row(4));
  expect(
    await recordedSessionPreset(admission, { ...session, nextInputSeq: 5 }, principal.subject.id, 1)
  ).toBe('standard');
});
