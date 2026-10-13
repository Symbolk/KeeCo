import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionCommand, SessionDocumentReference } from '@keeco/contracts';
import { ComputeHost, OfficeService } from '@keeco/office';
import { InMemoryDocumentStore } from '@keeco/document';
import {
  createCollaborationOfficeTarget,
  createAgentRunSessionExecutionPort
} from '@keeco/execution-plane';
import { AgentRunService, InMemoryRunStore } from '@keeco/agent-runtime';
import { verifySessionDocumentReferences } from '../packages/execution-plane/src/session-document-context.js';

const actor = { tenantId: 'tenant-1', userId: 'user-1' };
const hosts: ComputeHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
});

async function fixture() {
  const store = new InMemoryDocumentStore();
  const host = new ComputeHost();
  hosts.push(host);
  const service = new OfficeService({
    store,
    compute: (job, signal) => host.run(job, signal),
    installationAuthorizer: { authorize: async () => true },
    attachments: {
      read: async () => {
        throw new Error('unused');
      },
      publish: async (_actor, id, name) => ({ id, name })
    }
  });
  const created = (await service.invoke(
    actor,
    'create',
    JSON.stringify({ title: '协作.txt', format: 'text' }),
    'create'
  )) as { documentId: string; version: number; digest: string };
  const saved = (await service.invoke(
    actor,
    'transact',
    JSON.stringify({
      documentId: created.documentId,
      baseVersion: created.version,
      baseDigest: created.digest,
      commands: [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 1,
          expectedText: '\n',
          replacement: 'alpha beta'
        }
      ]
    }),
    'save'
  )) as typeof created;
  const reference: SessionDocumentReference = {
    selection: {
      documentId: saved.documentId,
      version: saved.version,
      digest: saved.digest,
      format: 'text',
      name: '协作.txt',
      label: '开头',
      startCharacter: 0,
      endCharacter: 5
    },
    annotations: []
  };
  const target = createCollaborationOfficeTarget({
    pool: {
      query: vi.fn(async () => ({ rowCount: 1, rows: [{ document_references: [reference] }] }))
    } as unknown as Pool,
    invoke: async (context, operation, body, key, report) => {
      try {
        return await service.invokeWithContext(context, operation, body, key);
      } finally {
        report({ resource: 'office-cordis-scope', released: true });
      }
    }
  });
  function command(
    operation: string,
    args: Record<string, unknown>,
    callId = operation
  ): ExecutionCommand {
    return {
      callId,
      attemptId: `attempt-${callId}`,
      leaseGeneration: 1,
      capabilityId: 'session.office',
      capabilityVersion: '1.0.0',
      input: {
        operation,
        arguments: args,
        invocation: {
          runId: 'run-1',
          callId,
          attemptId: `attempt-${callId}`,
          generation: 1,
          bindingDigest: 'digest',
          principal: {
            tenantId: actor.tenantId,
            workspaceId: 'workspace-1',
            subjectId: actor.userId,
            subjectKind: 'user',
            source: 'http-session'
          },
          modelIdentifier: null,
          modelCatalogId: null,
          modelSemanticDigest: null,
          agentReleaseId: null,
          tool: {
            capability: 'session.office',
            capabilityVersion: '1.0.0',
            plugin: null,
            operations: []
          }
        }
      },
      idempotencyKey: callId,
      deadlineMs: 10000,
      authorization: {
        tenantId: actor.tenantId,
        workspaceId: 'workspace-1',
        subject: actor.userId,
        grants: []
      },
      target: { id: 'collaboration-office', kind: 'local-trusted' }
    };
  }
  return { store, service, target, reference, saved, command };
}

describe('document human and AI collaboration boundary', () => {
  it('reports missing document IDs and oversized edit batches before review coverage', async () => {
    const { target, saved, command } = await fixture();
    expect(
      await target.execute(command('propose', { commands: [{ type: 'setTextBody' }] }))
    ).toMatchObject({
      outcome: 'failed',
      error: { code: 'invalid_request', message: expect.stringContaining('arguments.documentId') }
    });
    expect(
      await target.execute(
        command('propose', {
          documentId: saved.documentId,
          commands: Array.from({ length: 101 }, () => ({ type: 'setTextBody' }))
        })
      )
    ).toMatchObject({
      outcome: 'failed',
      error: { code: 'invalid_request', message: expect.stringContaining('1–100') }
    });
  });

  it('keeps a whole-document read pinned after a human commits a newer version', async () => {
    const { service, target, reference, command } = await fixture();
    const saved = (await service.invoke(
      actor,
      'create',
      JSON.stringify({
        format: 'docx',
        title: 'Whole document',
        plan: {
          kind: 'docx',
          title: 'Whole document',
          blocks: [{ type: 'paragraph', text: 'alpha' }]
        }
      }),
      'word-create'
    )) as { documentId: string; version: number; digest: string };
    reference.selection = {
      documentId: saved.documentId,
      version: saved.version,
      digest: saved.digest,
      format: 'docx',
      name: 'Whole document.docx',
      label: 'Whole document'
    };
    expect(
      await target.execute(command('inspect', { documentId: saved.documentId }, 'before'))
    ).toMatchObject({ outcome: 'succeeded' });
    await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: saved.documentId,
        baseVersion: saved.version,
        baseDigest: saved.digest,
        commands: [{ type: 'insertParagraph', text: 'human edit' }]
      }),
      'human-update'
    );
    const stale = await target.execute(
      command('inspect', { documentId: saved.documentId }, 'after')
    );
    expect(stale).toMatchObject({
      outcome: 'failed',
      error: { code: 'review_scope_denied', message: expect.stringContaining('Stop retrying') }
    });
    expect(stale.output).toBeUndefined();
  });

  it('checks ownership and exact current baseline before admission', async () => {
    const { store, reference } = await fixture();
    expect(await verifySessionDocumentReferences(store, actor, [reference])).toHaveLength(1);
    await expect(
      verifySessionDocumentReferences(store, { ...actor, userId: 'other' }, [reference])
    ).rejects.toThrow('not_authorized');
    await expect(
      verifySessionDocumentReferences(store, actor, [
        { ...reference, selection: { ...reference.selection, version: 1 } }
      ])
    ).rejects.toThrow('stale');
    await expect(
      verifySessionDocumentReferences(store, actor, [
        { ...reference, selection: { ...reference.selection, endCharacter: 0 } }
      ])
    ).rejects.toThrow('invalid');
  });

  it('narrows reads, converts direct writes into proposals, and commits only on human confirmation', async () => {
    const { store, service, target, reference, saved, command } = await fixture();
    const read = await target.execute(command('inspect', { documentId: saved.documentId }));
    expect(read).toMatchObject({ outcome: 'succeeded', output: { metadata: { text: 'alpha' } } });
    const proposed = await target.execute(
      command('transact', {
        documentId: saved.documentId,
        baseVersion: saved.version,
        baseDigest: saved.digest,
        commands: JSON.stringify([
          {
            type: 'patchSourceRange',
            startCharacter: 0,
            endCharacter: 5,
            expectedText: 'alpha',
            replacement: 'gamma'
          }
        ])
      })
    );
    expect(proposed).toMatchObject({
      outcome: 'succeeded',
      output: { status: 'pending', version: saved.version }
    });
    expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
      'alpha beta'
    );
    const proposal = proposed.output as { proposalId: string; proposalDigest: string };
    const persisted = await store.readProposal(actor, saved.documentId, proposal.proposalId);
    expect(persisted.metadata).toMatchObject({
      reviewScopes: [
        {
          documentId: reference.selection.documentId,
          version: reference.selection.version,
          startCharacter: 0,
          endCharacter: 5,
          reviewAnnotations: []
        }
      ]
    });
    expect(
      await target.execute(command('confirm', { documentId: saved.documentId, ...proposal }))
    ).toMatchObject({ outcome: 'failed' });
    await service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: saved.documentId,
        proposalId: proposal.proposalId,
        proposalDigest: proposal.proposalDigest
      }),
      'human-confirm'
    );
    expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
      'gamma beta'
    );
  });

  it('refuses an out-of-range edit and a stale proposal without overwriting human edits', async () => {
    const { store, service, target, saved, command } = await fixture();
    const args = {
      documentId: saved.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      commands: JSON.stringify([
        {
          type: 'patchSourceRange',
          startCharacter: 6,
          endCharacter: 10,
          expectedText: 'beta',
          replacement: 'changed'
        }
      ])
    };
    expect(await target.execute(command('transact', args))).toMatchObject({
      outcome: 'failed',
      error: { code: 'review_scope_denied' }
    });
    const candidate = await target.execute(
      command('propose', {
        ...args,
        commands: JSON.stringify([
          {
            type: 'patchSourceRange',
            startCharacter: 0,
            endCharacter: 5,
            expectedText: 'alpha',
            replacement: 'gamma'
          }
        ])
      })
    );
    const proposal = candidate.output as { proposalId: string; proposalDigest: string };
    await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        ...args,
        commands: [
          {
            type: 'patchSourceRange',
            startCharacter: 6,
            endCharacter: 10,
            expectedText: 'beta',
            replacement: 'human'
          }
        ]
      }),
      'human-write'
    );
    await expect(
      service.invoke(
        actor,
        'confirm',
        JSON.stringify({
          documentId: saved.documentId,
          proposalId: proposal.proposalId,
          proposalDigest: proposal.proposalDigest
        }),
        'stale-confirm'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
      'alpha human'
    );
    expect(
      await target.execute(command('inspect', { documentId: 'another-document' }, 'other'))
    ).toMatchObject({ outcome: 'failed', error: { code: 'review_scope_denied' } });
  });

  it('limits a selected-document run to the native Office tool and refuses plugin or agent bypasses', async () => {
    const { store, reference } = await fixture();
    const runStore = new InMemoryRunStore();
    const runs = new AgentRunService({
      store: runStore,
      targets: [],
      authority: 'test',
      scope: { tenantId: actor.tenantId, workspaceId: 'workspace-1' },
      workerId: 'test'
    });
    const prepare = vi
      .spyOn(runs, 'prepareSessionExecution')
      .mockResolvedValue({ outcome: 'refused', reason: 'observed', message: 'Observed binding' });
    const port = createAgentRunSessionExecutionPort({
      runs,
      runStore,
      workspaceId: 'workspace-1',
      nativeTools: ['session.office', 'session.delegate'],
      session: { documents: store, store: {} as never, admission: {} as never }
    });
    const input = {
      idempotencyKey: 'test',
      prompt: 'change',
      plugins: [],
      documentReferences: [reference],
      actor: {
        type: 'human' as const,
        id: actor.userId,
        authorityCeiling: { tenantId: actor.tenantId }
      }
    };
    await port.preflight(input);
    expect(prepare.mock.calls[0]?.[0].tools).toEqual(['session.office']);
    expect(await port.preflight({ ...input, agentId: 'agent' })).toMatchObject({ ok: false });
    expect(
      await port.preflight({
        ...input,
        plugins: [{ installationId: 'plugin', controlVersion: 1, operations: ['transact'] }]
      })
    ).toMatchObject({ ok: false });
  });
});
