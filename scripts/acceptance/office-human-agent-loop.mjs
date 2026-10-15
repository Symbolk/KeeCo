import assert from 'node:assert/strict';
import { newEntityId } from '@keeco/ids';
import { PgDocumentStore } from '@keeco/document';
import { ComputeHost, OfficeService } from '@keeco/office';
import { createCollaborationOfficeTarget, SESSION_OFFICE_CAPABILITY } from '@keeco/execution-plane';

// Deterministic tool dispatch, with real Session authorization, format engines,
// persisted revisions and HTTP human writes. This does not simulate an LLM verdict.
export async function verifyHumanAgentLoop({
  pool,
  actor,
  sessionId,
  workspaceId,
  office,
  saved,
  commands,
  text
}) {
  const runId = newEntityId();
  const principal = {
    tenantId: actor.tenantId,
    workspaceId,
    subject: { kind: 'user', id: actor.userId },
    source: 'http-session',
    delegatedBy: null
  };
  await pool.query(
    `INSERT INTO agent_runs(id,tenant_id,workspace_id,authority,idempotency_key,idempotency_digest,status,input,binding,budget,usage,lease_generation,barrier,driver_state,created_at,updated_at,run_role,execution_kind,session_id)
     VALUES($1,$2,$3,'local',$1,$1,'running',$4,$5,'{}','{}',0,'{}','{}',now(),now(),'root','legacy',$6)`,
    [runId, actor.tenantId, workspaceId, { principal, context: null }, { principal }, sessionId]
  );
  const host = new ComputeHost();
  const options = {
    store: new PgDocumentStore(pool),
    compute: (job, signal) => host.run(job, signal),
    installationAuthorizer: { authorize: async () => true },
    attachments: {
      read: async () => {
        throw Error('unused');
      },
      publish: async () => {
        throw Error('unused');
      }
    }
  };
  const service = new OfficeService(options);
  const target = createCollaborationOfficeTarget({
    pool,
    invoke: (context, op, body, key) => service.invokeWithContext(context, op, body, key)
  });
  const replace = (content) =>
    commands.map((command) =>
      command.type === 'setTextBody' && command.paragraphs
        ? { ...command, paragraphs: [{ runs: [{ text: content }] }] }
        : command.type === 'setTableCell'
          ? { ...command, value: content }
          : { ...command, text: content }
    );
  const agentText = `${text} · Agent 校订`;
  const finalText = `${agentText} · 人工复核`;
  const args = {
    documentId: saved.documentId,
    baseVersion: saved.version,
    baseDigest: saved.digest,
    commands: replace(agentText)
  };
  const callId = 'edit-existing-document';
  const invocation = {
    runId,
    callId,
    attemptId: 'attempt-1',
    generation: 1,
    bindingDigest: 'sha256:' + 'a'.repeat(64),
    principal: {
      tenantId: actor.tenantId,
      workspaceId,
      subjectId: actor.userId,
      subjectKind: 'user',
      source: 'http-session'
    },
    modelIdentifier: null,
    modelCatalogId: null,
    modelSemanticDigest: null,
    agentReleaseId: null,
    tool: {
      capability: SESSION_OFFICE_CAPABILITY,
      capabilityVersion: '1.0.0',
      operations: ['transact'],
      plugin: null
    }
  };
  const command = {
    callId,
    attemptId: 'attempt-1',
    leaseGeneration: 1,
    capabilityId: SESSION_OFFICE_CAPABILITY,
    capabilityVersion: '1.0.0',
    input: { operation: 'transact', arguments: args, invocation },
    idempotencyKey: callId,
    deadlineMs: 30000,
    authorization: { tenantId: actor.tenantId, workspaceId, subject: actor.userId, grants: [] },
    target: { id: 'collaboration-office', kind: 'local-trusted' }
  };
  let succeeded = false;
  try {
    const receipt = await target.execute(command);
    assert.equal(receipt.outcome, 'succeeded', JSON.stringify(receipt));
    const agent = receipt.output;
    assert.equal(agent.version, saved.version + 1);
    const replay = await target.execute(command);
    assert.equal(replay.outcome, 'succeeded');
    assert.equal(replay.output.version, agent.version);
    assert.equal(replay.output.digest, agent.digest);
    // A stale editor must never overwrite the Agent's saved change.
    await office('transact', { ...args, commands: replace('stale editor must not win') }, 409);
    const read = await office('inspect', { documentId: saved.documentId });
    assert.equal(read.digest, agent.digest);
    assert(JSON.stringify(read).includes(agentText));
    const final = await office('transact', {
      documentId: saved.documentId,
      baseVersion: read.version,
      baseDigest: read.digest,
      commands: replace(finalText)
    });
    assert.equal(final.version, agent.version + 1);
    // Recreate the service and repository adapter: no editor or worker cache is the authority.
    const reopenedService = new OfficeService({ ...options, store: new PgDocumentStore(pool) });
    try {
      const reopened = await reopenedService.invoke(
        actor,
        'inspect',
        JSON.stringify({ documentId: saved.documentId }),
        ''
      );
      assert.equal(reopened.digest, final.digest);
      assert(JSON.stringify(reopened).includes(finalText));
    } finally {
      await reopenedService.close();
    }
    const humanOperation = await options.store.readOperation(
      actor,
      final.documentId,
      final.operationId
    );
    const agentOperation = await options.store.readOperation(
      actor,
      agent.documentId,
      agent.operationId
    );
    assert.equal(humanOperation.source, 'human');
    assert.equal(agentOperation.source, 'model');
    console.log(
      JSON.stringify({
        scenario: 'human-agent-human-reopen',
        format: saved.format,
        versions: [saved.version, agent.version, final.version],
        idempotentReplay: true,
        staleWriteRejected: true,
        model: 'deterministic-tool-dispatch'
      })
    );
    succeeded = true;
    return final;
  } finally {
    await service.close();
    await host.dispose();
    await pool.query('UPDATE agent_runs SET status=$2, updated_at=now() WHERE id=$1', [
      runId,
      succeeded ? 'succeeded' : 'failed'
    ]);
  }
}
