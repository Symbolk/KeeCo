import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import type { ModelGenerateRequest } from '@keeco/agent-runtime';
import {
  GRAPH_DRIVER_VERSION,
  graphModelFence,
  graphSequenceCallKey,
  type GraphDriverState
} from '@keeco/agent-runtime/graph';
import { createLocalDataModelSourceValidator } from '../apps/api/src/local-data-model-sources.js';
import { createLocalFileModelInputValidator } from '../apps/api/src/local-file-model-input.js';

let root: string;
let db: SqliteDatabase;
let store: SqliteRunStore;
let run: { id: string };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-data-legacy-proof-'));
  db = await SqliteDatabase.open(join(root, 'state.sqlite'));
  store = await SqliteRunStore.open(db);
  run = { id: newEntityId() };
  await db.query(
    `INSERT INTO agent_runs(id,tenant_id,workspace_id,authority,idempotency_key,idempotency_digest,status,input,budget,usage,lease_generation,barrier,driver_state,created_at,updated_at,execution_kind)
     VALUES(?,?,?,'test',?,?,'running','{}','{}','{}',1,'null','null',0,0,'legacy')`,
    [run.id, newEntityId(), newEntityId(), run.id, run.id]
  );
});
afterEach(async () => {
  await db?.close();
  if (root) await rm(root, { recursive: true, force: true });
});
async function receipt(graph = false, failed = false) {
  const id = newEntityId();
  const providerId = 'original-provider-call';
  const args = '{ "question": "Read the original source" }';
  const source = {
    resource: { kind: 'keeco', owner: 'document', entityId: newEntityId() },
    revision: '1',
    digest: `sha256:${'a'.repeat(64)}`,
    readMode: 'immutable'
  };
  const body = { status: 'supported', sources: [{ version: source }] };
  const result = { text: JSON.stringify(body) };
  const error = { code: 'source_denied', message: 'Original source revoked' };
  await db.query(
    `INSERT INTO agent_calls(id,run_id,task_id,kind,status,capability_id,capability_version,input,idempotency_key,generation,attempt_count,side_effect,result,error,created_at,updated_at)
     VALUES(?,?,?,'tool',?,'data.query','1',?,?,1,1,'none',?,?,0,0)`,
    [
      id,
      run.id,
      newEntityId(),
      failed ? 'failed' : 'succeeded',
      JSON.stringify({
        toolCallId: providerId,
        rawArguments: args,
        ...(graph
          ? { graphRequest: { version: GRAPH_DRIVER_VERSION, key: 'branch-a', sequence: 1 } }
          : {})
      }),
      id,
      failed ? null : JSON.stringify(result),
      failed ? JSON.stringify(error) : null
    ]
  );
  const content = failed
    ? graph
      ? JSON.stringify(error)
      : 'tool failed: source_denied\nOriginal source revoked'
    : graph
      ? JSON.stringify(result)
      : result.text;
  const messages = [
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: providerId, name: 'data.query', arguments: args }]
    },
    { role: 'tool', content, toolCallId: providerId, toolName: 'data.query' }
  ];
  const consume = vi.fn(async () => {});
  const validate = createLocalDataModelSourceValidator(
    Object.assign(
      {
        readToolEvidence: store.readToolEvidence.bind(store),
        consume
      },
      { format: 'legacy' as const, listCalls: store.listCalls.bind(store) }
    )
  );
  return { id, providerId, args, source, messages, consume, validate };
}

it.each([false, true])(
  'uses original %s tool receipts and preserves the authority call ID',
  async (graph) => {
    const w = await receipt(graph);
    await w.validate(run, w.messages);
    expect(w.consume).toHaveBeenCalledWith(
      run,
      'data.query',
      JSON.parse(w.args),
      [w.source],
      undefined,
      undefined,
      expect.objectContaining({
        callId: w.id,
        arguments: { content: w.args, encoding: 'recorded-json' }
      })
    );
    w.consume.mockRejectedValueOnce(Error('source_revoked'));
    await expect(w.validate(run, w.messages)).rejects.toThrow('source_revoked');
  }
);
it.each([false, true])(
  'accepts only the exact recorded %s failure without pretending it has source content',
  async (graph) => {
    const w = await receipt(graph, true);
    await w.validate(run, w.messages);
    expect(w.consume).not.toHaveBeenCalled();
    w.messages[1]!.content = 'secret content disguised as a failure';
    await expect(w.validate(run, w.messages)).rejects.toThrow('data_model_evidence_invalid');
  }
);
it.each(['arguments', 'result', 'media', 'unknown'] as const)(
  'rejects altered %s before source consumption',
  async (change) => {
    const w = await receipt();
    if (change === 'arguments') w.messages[0]!.toolCalls![0]!.arguments = '{}';
    if (change === 'result') w.messages[1]!.content += 'changed';
    if (change === 'media')
      Object.assign(w.messages[1]!, { contentParts: [{ type: 'text', text: 'unrecorded' }] });
    if (change === 'unknown')
      await db.query("UPDATE agent_calls SET status='unknown' WHERE id=?", [w.id]);
    await expect(w.validate(run, w.messages)).rejects.toThrow('data_model_evidence_invalid');
    expect(w.consume).not.toHaveBeenCalled();
  }
);
it('refuses ambiguous provider IDs across durable calls instead of selecting another source', async () => {
  const w = await receipt();
  await receipt(true);
  await expect(w.validate(run, w.messages)).rejects.toThrow(
    /ambiguous|data_model_evidence_invalid/
  );
  expect(w.consume).not.toHaveBeenCalled();
});

async function model(
  w: Awaited<ReturnType<typeof receipt>>,
  hooks: Partial<Parameters<typeof createLocalFileModelInputValidator>[0]> = {}
) {
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  const callId = newEntityId(),
    attemptId = newEntityId();
  await db.query('UPDATE agent_runs SET tenant_id=?,input=?,binding=?,barrier=? WHERE id=?', [
    actor.tenantId,
    JSON.stringify({ principal: { subject: { id: actor.userId } } }),
    JSON.stringify({ closureDigest: 'original-binding' }),
    JSON.stringify({ active: false }),
    run.id
  ]);
  await db.query(
    `INSERT INTO agent_calls(id,run_id,task_id,kind,status,capability_id,capability_version,input,idempotency_key,generation,attempt_count,side_effect,created_at,updated_at)
     VALUES(?,?,?,'model','dispatched','model.generate','1',?,?,1,1,'none',0,0)`,
    [callId, run.id, newEntityId(), JSON.stringify({ transcript: w.messages }), callId]
  );
  await db.query(
    "INSERT INTO agent_attempts(id,call_id,run_id,generation,target_id,status,lease_expires_at,dispatched_at) VALUES(?,?,?,1,?,'in-flight',?,?)",
    [
      attemptId,
      callId,
      run.id,
      newEntityId(),
      new Date(Date.now() + 60_000).toISOString(),
      new Date().toISOString()
    ]
  );
  const invocation = {
    runId: run.id,
    callId,
    attemptId,
    generation: 1,
    bindingDigest: 'original-binding',
    principal: { tenantId: actor.tenantId, subjectId: actor.userId }
  } as ModelGenerateRequest['invocation'];
  const validate = createLocalFileModelInputValidator(
    Object.assign(
      {
        store: () => store,
        owner: async () => {},
        getInput: async () => {
          throw Error('No user attachments in this original call');
        },
        input: async <T>(_actor: unknown, check: () => Promise<void>, work: () => Promise<T>) => {
          await check();
          return work();
        }
      },
      { legacyToolSources: w.validate },
      hooks
    )
  );
  return { actor, invocation, validate, callId };
}
it('consumes only the original model Call transcript and ignores caller replacement messages', async () => {
  const w = await receipt();
  const m = await model(w);
  await m.validate(m.actor, m.invocation, { transcript: [] } as unknown as ModelGenerateRequest);
  expect(w.consume).toHaveBeenCalledTimes(1);
  w.consume.mockRejectedValueOnce(Error('source_revoked'));
  await expect(m.validate(m.actor, m.invocation)).rejects.toThrow('source_revoked');
});
it.each(['stop', 'input'] as const)(
  'rechecks the original dispatch after a source await changes %s',
  async (change) => {
    const w = await receipt();
    const m = await model(w);
    w.consume.mockImplementationOnce(async () => {
      if (change === 'stop')
        await db.query("UPDATE agent_runs SET status='canceled' WHERE id=?", [run.id]);
      else
        await db.query('UPDATE agent_calls SET input=? WHERE id=?', [
          JSON.stringify({ transcript: [] }),
          m.callId
        ]);
    });
    await expect(m.validate(m.actor, m.invocation)).rejects.toThrow(
      /file_model_(dispatch_invalid|input_changed)/
    );
  }
);
it('proves the original graph branch before consuming its historical tool sources', async () => {
  const w = await receipt(true),
    m = await model(w);
  const state: GraphDriverState = {
    version: GRAPH_DRIVER_VERSION,
    runId: run.id,
    generation: 1,
    planDigest: 'original-plan',
    status: 'running',
    transitions: 0,
    ready: [],
    frames: [],
    settled: [],
    failures: [],
    output: null,
    pending: [
      {
        key: 'branch-a',
        attempt: 1,
        input: { kind: 'null' },
        token: {
          nodeId: 'node-a',
          path: [],
          input: { kind: 'null' },
          outputs: [],
          locals: [],
          frames: []
        }
      }
    ]
  };
  await db.query('UPDATE agent_runs SET driver_state=? WHERE id=?', [
    JSON.stringify(state),
    run.id
  ]);
  await db.query('UPDATE agent_calls SET input=?,idempotency_key=? WHERE id=?', [
    JSON.stringify({
      transcript: w.messages,
      graphRequest: {
        version: GRAPH_DRIVER_VERSION,
        key: 'branch-a',
        planDigest: state.planDigest,
        attempt: 1,
        nodeId: 'node-a',
        path: [],
        sequence: 2
      },
      graphContextFence: graphModelFence(state, 'branch-a')
    }),
    graphSequenceCallKey('branch-a', 2),
    m.callId
  ]);
  await m.validate(m.actor, m.invocation);
  expect(w.consume).toHaveBeenCalledTimes(1);
  state.pending[0]!.attempt++;
  await db.query('UPDATE agent_runs SET driver_state=? WHERE id=?', [
    JSON.stringify(state),
    run.id
  ]);
  await expect(m.validate(m.actor, m.invocation)).rejects.toThrow('file_model_graph_input_changed');
});
it.each(['assistant', 'tool'] as const)(
  'reads retained %s media only from the original Call and revalidates its owner',
  async (role) => {
    const w = await receipt();
    const source = {
      kind: 'attachment' as const,
      attachmentId: newEntityId(),
      mediaType: 'image/png',
      digest: `sha256:${'b'.repeat(64)}`
    };
    const part = { type: 'image', source };
    if (role === 'assistant') Object.assign(w.messages[0]!, { contentParts: [part] });
    else {
      const value = { ...JSON.parse(w.messages[1]!.content), modelContentParts: [part] };
      w.messages[1]!.content = JSON.stringify(value);
      Object.assign(w.messages[1]!, {
        contentParts: [{ type: 'text', text: w.messages[1]!.content }, part]
      });
      await db.query('UPDATE agent_calls SET result=? WHERE id=?', [
        JSON.stringify({ text: w.messages[1]!.content }),
        w.id
      ]);
    }
    let allowed = true;
    const artifactId = newEntityId();
    const m = await model(w, {
      metadata: async (_actor, id) => {
        if (!allowed) throw Error('original_media_revoked');
        expect(id).toBe(source.attachmentId);
        return { id, artifactId, digest: source.digest, mediaType: source.mediaType };
      },
      document: async (_actor, _action, check, work) => {
        await check();
        return work();
      }
    });
    await m.validate.media(m.actor, m.invocation, source);
    expect(w.consume).toHaveBeenCalledTimes(1);
    await expect(
      m.validate.media(m.actor, m.invocation, { ...source, attachmentId: newEntityId() })
    ).rejects.toThrow('file_model_attachment_provenance_invalid');
    await expect(
      m.validate.media(m.actor, m.invocation, { ...source, digest: `sha256:${'c'.repeat(64)}` })
    ).rejects.toThrow('file_model_attachment_provenance_invalid');
    allowed = false;
    await expect(m.validate.media(m.actor, m.invocation, source)).rejects.toThrow(
      'original_media_revoked'
    );
  }
);
