import { afterEach, describe, expect, it } from 'vitest';
import { createPluginTarget, type InvocationContext } from '@keeco/agent-runtime';
import type { ExecutionCommand } from '@keeco/contracts';
import { InMemoryDocumentStore } from '@keeco/document';
import { ComputeHost } from '@keeco/office';
import { createOfficePluginExecutor, firstPartyOfficeAuthorizer } from '@keeco/execution-plane';

const closes: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
function world() {
  const store = new InMemoryDocumentStore();
  const compute = new ComputeHost();
  const runtime = createOfficePluginExecutor({
    store,
    compute: (job, signal) => compute.run(job, signal),
    installationAuthorizer: firstPartyOfficeAuthorizer(),
    attachments: {
      read: async () => {
        throw new Error('No fixture attachments');
      },
      publish: async () => {
        throw new Error('No fixture attachment publication');
      }
    }
  });
  closes.push(
    () => compute.dispose(),
    () => runtime.close()
  );
  const target = createPluginTarget([runtime.executor]);
  const command = (
    operation: string,
    args: Record<string, unknown>,
    callId = 'call_office001',
    attempt = 'attempt_office001',
    actor = 'alice'
  ): ExecutionCommand => {
    const invocation: InvocationContext = {
      runId: 'run_office001',
      callId,
      attemptId: attempt,
      generation: 1,
      bindingDigest: `sha256:${'a'.repeat(64)}`,
      principal: {
        tenantId: 'personal',
        workspaceId: 'default',
        subjectId: actor,
        subjectKind: 'user',
        source: 'http-session'
      },
      modelIdentifier: null,
      modelCatalogId: null,
      modelSemanticDigest: null,
      agentReleaseId: null,
      tool: {
        capability: 'plugin.keeco-office',
        capabilityVersion: '1.1.0',
        operations: runtime.executor.operations.map((op) => op.name),
        plugin: {
          installationId: 'installed-office',
          installationControlVersion: 1,
          packageKey: 'keeco-office',
          packageVersion: '1.0.0',
          packageDigest: `sha256:${'b'.repeat(64)}`
        }
      }
    };
    return {
      callId,
      attemptId: attempt,
      leaseGeneration: 1,
      capabilityId: 'plugin.keeco-office',
      capabilityVersion: '1.1.0',
      idempotencyKey: callId,
      deadlineMs: 10000,
      authorization: { tenantId: 'personal', workspaceId: 'default', subject: actor, grants: [] },
      target: { id: 'plugin-platform', kind: 'local-trusted' },
      input: { operation, arguments: args, invocation }
    };
  };
  return { target, command, store };
}

describe('Office through the sealed plugin execution target', () => {
  it('declares operation arguments and creates real Document bytes without passing transport fields to Office', async () => {
    const { target, command, store } = world();
    const capability = target.describeCapability('plugin.keeco-office')!;
    const schema = capability.inputSchema;
    if (!schema) throw new Error('Office capability must declare an input schema');
    expect(capability.sideEffect).toBe('idempotent');
    expect(capability.sideEffectForInput?.({ operation: 'inspect', arguments: {} })).toBe('none');
    expect(capability.sideEffectForInput?.({ operation: 'create', arguments: {} })).toBe(
      'idempotent'
    );
    expect(capability.sideEffectForInput?.({ operation: 'unknown', arguments: {} })).toBe(
      'idempotent'
    );
    expect(schema.required).toEqual(['arguments', 'operation']);
    expect(schema.additionalProperties).toBe(false);
    const created = await target.execute(
      command('create', { title: 'Real Office', theme: 'business' })
    );
    expect(created.outcome, JSON.stringify(created)).toBe('succeeded');
    expect(created.effectReport?.sideEffect).toBe('idempotent');
    const documentId = created.output!.documentId as string;
    const inspected = await target.execute(command('inspect', { documentId }, 'call_inspect001'));
    expect(inspected.outcome, JSON.stringify(inspected)).toBe('succeeded');
    expect(inspected.effectReport?.sideEffect).toBe('none');
    expect(inspected.output).toMatchObject({ version: 1, format: 'pptx' });
    const revision = await store.readDocument(
      { tenantId: 'personal', userId: 'alice' },
      documentId,
      1
    );
    expect(revision.content.subarray(0, 2).toString()).toBe('PK');
  });

  it('replays a committed mutation across different attempts of one logical call and rejects changed input', async () => {
    const { target, command } = world();
    const first = await target.execute(command('create', { title: 'One document' }));
    expect(first.outcome, JSON.stringify(first)).toBe('succeeded');
    const recovered = await target.execute(
      command('create', { title: 'One document' }, 'call_office001', 'attempt_recovered001')
    );
    expect(recovered.outcome, JSON.stringify(recovered)).toBe('succeeded');
    expect(recovered.output).toEqual(first.output);
    const conflicting = await target.execute(
      command('create', { title: 'Changed input' }, 'call_office001', 'attempt_conflict001')
    );
    expect(conflicting.outcome).toBe('failed');
    expect(conflicting.error?.message).toContain('idempotency');
  });

  it('keeps document access on the sealed actor and denies model self-approval', async () => {
    const { target, command } = world();
    const forged = await target.execute(
      command('create', { title: 'Forged', tenantId: 'company' })
    );
    expect(forged.outcome).toBe('failed');
    const created = await target.execute(command('create', { title: 'Owned' }, 'call_create002'));
    const documentId = created.output!.documentId as string;
    const denied = await target.execute(
      command('inspect', { documentId }, 'call_read002', 'attempt_read002', 'other')
    );
    expect(denied.outcome).toBe('failed');
    const inspected = await target.execute(command('inspect', { documentId }, 'call_inspect003'));
    const metadata = inspected.output!.metadata as { slides: { slideId: string }[] };
    const proposal = await target.execute(
      command(
        'propose',
        {
          documentId,
          commands: [
            { type: 'setNotes', slideId: metadata.slides[0]!.slideId, text: 'Suggested note' }
          ]
        },
        'call_propose001'
      )
    );
    expect(proposal.outcome, JSON.stringify(proposal)).toBe('succeeded');
    const confirmed = await target.execute(
      command(
        'confirm',
        {
          documentId,
          proposalId: proposal.output!.proposalId,
          proposalDigest: proposal.output!.proposalDigest
        },
        'call_confirm001'
      )
    );
    expect(confirmed.outcome).toBe('failed');
    expect(confirmed.error?.message).toContain('model invocations cannot confirm proposals');
  });
});
