/**
 * WP09 §10.3 step 4 — steer supplements with attachments (附图) and target
 * annotations (元素标注) at the Session boundary:
 * - the submission boundary validates the annotation block and content shape;
 * - the delivery seam prepares attachment-sourced parts owner-scoped under
 *   the submitting human's actor and sealed model route, renders the
 *   validated annotations into the delivered text, and defers (never drops
 *   or fabricates) when the parts cannot be prepared yet.
 */
import { describe, expect, it } from 'vitest';
import {
  SessionAdvance,
  SessionScheduler,
  type RunFacts,
  type SteerAttachmentPorts,
  type SteerDeliveryPort
} from '@keeco/execution-plane';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  createMemorySessionCore,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';

const TENANT = 'tenant-a';
const WORKSPACE = 'ws-1';
const actor: SessionActorRef = {
  type: 'human',
  id: 'u1',
  authorityCeiling: {
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    // The sealed model route of the run being steered — the fact the
    // delivery seam reads to decide attachment preparation semantics.
    executionBinding: { model: { routeProtocol: 'openai.chat' } }
  }
};

class ScriptedPort implements SessionExecutionPort {
  submittedCount = 0;
  async preflight() {
    return { ok: true as const };
  }
  async submitRun(input: { kind: string }) {
    if (input.kind === 'steer')
      return { outcome: 'deferred' as const, reason: 'steer_run_input_adoption_pending' };
    this.submittedCount += 1;
    return { outcome: 'created' as const, runId: `run-${this.submittedCount}` };
  }
  async cancelRun() {
    return true;
  }
}

const attachment = (id: string) => ({
  id,
  artifactId: `artifact-${id}`,
  name: `${id}.png`,
  mediaType: 'image/png',
  content: Buffer.from([8, 8, 8, 8])
});

interface DeliveryCapture {
  runId: string;
  inputId: string;
  text: string;
  parts?: readonly unknown[];
}

function harness(
  options: {
    steerAttachments?: SteerAttachmentPorts;
    deliverOutcome?: 'delivered' | 'steer_not_supported' | 'delivery_refused';
  } = {}
) {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const service = new SessionService({
    store,
    admission,
    execution: new ScriptedPort(),
    kick: () => undefined
  });
  const deliveries: DeliveryCapture[] = [];
  const steer: SteerDeliveryPort = {
    deliver: async (input) => {
      deliveries.push({
        runId: input.runId,
        inputId: input.inputId,
        text: input.text,
        ...(input.parts?.length ? { parts: [...input.parts] } : {})
      });
      return options.deliverOutcome ?? 'delivered';
    }
  };
  const facts = new Map<string, RunFacts>();
  const advance = new SessionAdvance({
    service,
    admission,
    store,
    steer,
    ...(options.steerAttachments ? { steerAttachments: options.steerAttachments } : {}),
    runs: { getRun: async (_tenantId, runId) => facts.get(runId) ?? null },
    requeueGraceMs: 0
  });
  const scheduler = new SessionScheduler({
    admission,
    advance,
    onError: () => undefined
  });
  return { service, store, admission, scheduler, deliveries, facts };
}

async function startSession(h: ReturnType<typeof harness>): Promise<string> {
  const credential = await h.service.createDraft(TENANT, actor);
  const result = await h.service.submit({ tenantId: TENANT, workspaceId: WORKSPACE }, actor, {
    submissionToken: credential.submissionToken,
    text: 'start',
    kind: 'advance'
  });
  if (!result.ok) throw new Error(`submit failed: ${result.code}`);
  return result.sessionId;
}

async function submitSteer(
  h: ReturnType<typeof harness>,
  sessionId: string,
  body: Record<string, unknown>
): Promise<{ inputId: string }> {
  const credential = await h.service.createDraft(TENANT, actor);
  const result = await h.service.submit({ tenantId: TENANT, workspaceId: WORKSPACE }, actor, {
    submissionToken: credential.submissionToken,
    sessionId,
    kind: 'steer',
    targetRunId: 'run-1',
    ...body
  });
  if (!result.ok) throw new Error(`steer submit failed: ${result.code}`);
  return { inputId: result.inputId };
}

describe('WP09 steer attachments and annotations at the Session boundary', () => {
  it('refuses malformed annotation blocks and empty steer content at submission', async () => {
    const h = harness();
    const sessionId = await startSession(h);
    const credential = await h.service.createDraft(TENANT, actor);
    const malformed = await h.service.submit({ tenantId: TENANT, workspaceId: WORKSPACE }, actor, {
      submissionToken: credential.submissionToken,
      sessionId,
      kind: 'steer',
      targetRunId: 'run-1',
      content: {
        text: '处理这个目标',
        annotations: [{ resourceId: 'r1', targetRef: 't1', observationId: 'o1' }]
      }
    });
    expect(malformed).toMatchObject({ ok: false, code: 'steer_annotations_invalid', status: 422 });

    const secondCredential = await h.service.createDraft(TENANT, actor);
    const empty = await h.service.submit({ tenantId: TENANT, workspaceId: WORKSPACE }, actor, {
      submissionToken: secondCredential.submissionToken,
      sessionId,
      kind: 'steer',
      targetRunId: 'run-1',
      content: { text: '' }
    });
    expect(empty).toMatchObject({ ok: false, code: 'steer_content_invalid', status: 422 });
  });

  it('delivers an attached steer whose authority ceiling is not empty', async () => {
    const reads: Array<{ userId: string; id: string }> = [];
    const ports: SteerAttachmentPorts = {
      read: async (documentActor, id) => {
        reads.push({ userId: documentActor.userId, id });
        return attachment(id);
      }
    };
    const h = harness({ steerAttachments: ports });
    const sessionId = await startSession(h);
    const { inputId } = await submitSteer(h, sessionId, {
      text: '看这张截图',
      attachmentVersionIds: ['att_steer']
    });
    const stored = await h.admission.getInput({ tenantId: TENANT }, sessionId, inputId);
    expect(stored?.authorityCeiling).toMatchObject({
      executionBinding: { model: { routeProtocol: 'openai.chat' } }
    });
    const listed = await h.admission.listInputs({ tenantId: TENANT }, sessionId, {
      withAuthorityCeiling: false
    });
    expect(listed.find((row) => row.id === inputId)?.authorityCeiling).toBeNull();
    h.facts.set('run-1', {
      runId: 'run-1',
      status: 'running',
      executionKind: 'legacy',
      runRole: 'root',
      output: null,
      failure: null
    });
    await h.scheduler.pump();
    await h.scheduler.pump();
    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0]).toMatchObject({ runId: 'run-1', inputId, text: '看这张截图' });
    expect(reads).toEqual([{ userId: 'u1', id: 'att_steer' }]);
    expect(h.deliveries[0]!.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'image',
          source: expect.objectContaining({
            kind: 'attachment',
            attachmentId: 'att_steer',
            mediaType: 'image/png'
          })
        })
      ])
    );
    expect(await h.admission.getInput({ tenantId: TENANT }, sessionId, inputId)).toMatchObject({
      status: 'runtime_received'
    });
  });

  it('prepares attachment parts owner-scoped and delivers them with the steer text', async () => {
    const reads: Array<{ userId: string; id: string }> = [];
    const ports: SteerAttachmentPorts = {
      read: async (documentActor, id) => {
        reads.push({ userId: documentActor.userId, id });
        return attachment(id);
      }
    };
    const h = harness({ steerAttachments: ports });
    const sessionId = await startSession(h);
    const { inputId } = await submitSteer(h, sessionId, {
      text: '看这张截图',
      attachmentVersionIds: ['att_steer']
    });
    h.facts.set('run-1', {
      runId: 'run-1',
      status: 'running',
      executionKind: 'legacy',
      runRole: 'root',
      output: null,
      failure: null
    });
    await h.scheduler.pump();
    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0]).toMatchObject({ runId: 'run-1', inputId, text: '看这张截图' });
    // Attachment reads happen under the submitting human's own actor.
    expect(reads).toEqual([{ userId: 'u1', id: 'att_steer' }]);
    const parts = h.deliveries[0]!.parts as { type: string; source?: { kind: string } }[];
    // image/png attachment → attachment-sourced image part (plus its text fact).
    expect(parts).toHaveLength(2);
    expect(parts[1]).toMatchObject({
      type: 'image',
      source: { kind: 'attachment', attachmentId: 'att_steer', mediaType: 'image/png' }
    });
    expect(await h.admission.getInput({ tenantId: TENANT }, sessionId, inputId)).toMatchObject({
      status: 'runtime_received'
    });
  });

  it('renders validated target annotations into the delivered supplement text', async () => {
    const h = harness();
    const sessionId = await startSession(h);
    const annotations = [
      {
        resourceId: 'res-1',
        targetRef: 'target-7',
        observationId: 'obs-3',
        revision: 2,
        transformRevision: 4,
        note: '这里'
      }
    ];
    const { inputId } = await submitSteer(h, sessionId, {
      content: { text: '按标注处理', annotations }
    });
    await h.scheduler.pump();
    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0]!.text).toBe(
      `按标注处理\n\n[target annotations]\n${JSON.stringify(annotations)}`
    );
    expect(h.deliveries[0]!.parts).toBeUndefined();
    expect(await h.admission.getInput({ tenantId: TENANT }, sessionId, inputId)).toMatchObject({
      status: 'runtime_received'
    });
  });

  it('defers steers with attachments when the ports are absent or the read fails, without delivering', async () => {
    // Absent ports — the input keeps its deferred evidence.
    const bare = harness();
    const sessionIdBare = await startSession(bare);
    const { inputId: deferredId } = await submitSteer(bare, sessionIdBare, {
      text: '看这张截图',
      attachmentVersionIds: ['att_steer']
    });
    await bare.scheduler.pump();
    await bare.scheduler.pump();
    expect(bare.deliveries).toHaveLength(0);
    expect(
      await bare.admission.getInput({ tenantId: TENANT }, sessionIdBare, deferredId)
    ).toMatchObject({ status: 'accepted', claim: null });

    // Read failure — still deferred, retried later, never delivered half.
    const failing = harness({
      steerAttachments: {
        read: async () => {
          throw new Error('document_not_found');
        }
      }
    });
    const sessionIdFail = await startSession(failing);
    const { inputId: failedId } = await submitSteer(failing, sessionIdFail, {
      text: '看这张截图',
      attachmentVersionIds: ['att_gone']
    });
    await failing.scheduler.pump();
    await failing.scheduler.pump();
    expect(failing.deliveries).toHaveLength(0);
    expect(
      await failing.admission.getInput({ tenantId: TENANT }, sessionIdFail, failedId)
    ).toMatchObject({ status: 'accepted', claim: null });
  });

  it('defers a steer whose sealed binding exposes no model route, even with ports present', async () => {
    const h = harness({
      steerAttachments: { read: async (_actor, id) => attachment(id) }
    });
    const sessionId = await startSession(h);
    // Same human, but this input's ceiling lost the execution binding —
    // preparation cannot know the route, so the input defers.
    const unbound: SessionActorRef = {
      type: 'human',
      id: 'u1',
      authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
    };
    const credential = await h.service.createDraft(TENANT, unbound);
    const result = await h.service.submit({ tenantId: TENANT, workspaceId: WORKSPACE }, unbound, {
      submissionToken: credential.submissionToken,
      sessionId,
      kind: 'steer',
      targetRunId: 'run-1',
      text: '看这张截图',
      attachmentVersionIds: ['att_steer']
    });
    if (!result.ok) throw new Error(result.code);
    await h.scheduler.pump();
    await h.scheduler.pump();
    expect(h.deliveries).toHaveLength(0);
    expect(
      await h.admission.getInput({ tenantId: TENANT }, sessionId, result.inputId)
    ).toMatchObject({ status: 'accepted', claim: null });
  });

  it('rejects a steer with attachments once the delivery outcome says steer_not_supported', async () => {
    const h = harness({
      steerAttachments: { read: async (_actor, id) => attachment(id) },
      deliverOutcome: 'steer_not_supported'
    });
    const sessionId = await startSession(h);
    const { inputId } = await submitSteer(h, sessionId, {
      text: '看这张截图',
      attachmentVersionIds: ['att_steer']
    });
    await h.scheduler.pump();
    await h.scheduler.pump();
    expect(h.deliveries).toHaveLength(1);
    expect(await h.admission.getInput({ tenantId: TENANT }, sessionId, inputId)).toMatchObject({
      status: 'rejected',
      blockedReason: 'steer_not_supported',
      claim: null
    });
  });
});
