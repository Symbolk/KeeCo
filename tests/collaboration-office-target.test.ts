import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionCommand } from '@keeco/contracts';
import type { OfficeInvocationContext } from '@keeco/office';
import {
  COLLABORATION_OFFICE_CAPABILITY,
  createCollaborationOfficeTarget
} from '@keeco/execution-plane';

function command(attemptId = 'attempt-1'): ExecutionCommand {
  return {
    callId: 'call-1',
    attemptId,
    leaseGeneration: 1,
    capabilityId: COLLABORATION_OFFICE_CAPABILITY,
    capabilityVersion: '1.0.0',
    input: {
      operation: 'create',
      arguments: { title: 'Authorized document' },
      invocation: {
        runId: 'inner-1',
        callId: 'call-1',
        attemptId,
        generation: 1,
        bindingDigest: 'digest',
        principal: {
          tenantId: 'tenant-1',
          workspaceId: 'workspace-1',
          subjectId: 'user-1',
          subjectKind: 'user',
          source: 'http-session'
        },
        modelIdentifier: null,
        modelCatalogId: null,
        modelSemanticDigest: null,
        agentReleaseId: null,
        tool: {
          capability: COLLABORATION_OFFICE_CAPABILITY,
          capabilityVersion: '1.0.0',
          plugin: null,
          operations: []
        }
      }
    },
    idempotencyKey: 'office-key',
    deadlineMs: 10_000,
    authorization: {
      tenantId: 'tenant-1',
      workspaceId: 'workspace-1',
      subject: 'user-1',
      grants: []
    },
    target: { id: 'collaboration-office', kind: 'local-trusted' }
  };
}

describe('Collaboration-native Cordis Office dispatch gate', () => {
  it('describes the exact create and write contract to the collaboration model', () => {
    const target = createCollaborationOfficeTarget({
      pool: {} as Pool,
      invoke: vi.fn()
    });
    const capability = target.describeCapability(COLLABORATION_OFFICE_CAPABILITY);
    expect(capability?.sideEffect).toBe('idempotent');
    for (const operation of ['capabilities', 'inspect', 'render', 'listproposals']) {
      expect(capability?.sideEffectForInput?.({ operation, arguments: {} })).toBe('none');
    }
    for (const operation of ['create', 'transact', 'export', 'unknown']) {
      expect(capability?.sideEffectForInput?.({ operation, arguments: {} })).toBe('idempotent');
    }
    expect(capability?.sideEffectForInput?.({ operation: 'inspect' })).toBe('idempotent');
    expect(capability?.description).toContain('Do not pass filename, name or slides');
    expect(capability?.description).toContain('JSON-encoded string');
    expect(capability?.description).toContain('code titles must be portable filenames');
    expect(capability?.description).toContain(
      'replaceSourceText accepts only type, find, replacement, expectedMatches'
    );
    expect(capability?.description).toContain(
      'patchSourceRange accepts only type, startCharacter, endCharacter, expectedText and replacement'
    );
    expect(capability?.description).toContain('Do not mix the two source command shapes');
    expect(capability?.description).toContain('insertParagraph accepts type, text');
    expect(capability?.description).toContain('do not pass clientRef');
    expect(capability?.description).toContain(
      'replaceText accepts elementId, expectedText and text'
    );
    expect(capability?.description).toContain('setTextBody accepts elementId and paragraphs');
    expect(capability?.description).toContain('omitting slideId never creates a page');
    expect(capability?.description).toContain('To create another PPTX page use insertSlide');
    expect(capability?.description).toContain(
      'Never report a document as created or edited without succeeded tool calls'
    );
    const properties = capability?.inputSchema?.['properties'] as
      Record<string, { description?: string }> | undefined;
    expect(properties?.['arguments']?.description).toContain('create accepts title, format');
    expect(properties?.['arguments']?.description).toContain(
      'Never put source range fields on replaceSourceText'
    );
    expect(properties?.['arguments']?.description).toContain(
      'setTextBody uses paragraphs, not text'
    );
  });

  it('refuses a free Agent run with no exact Collaboration relation before mounting Office', async () => {
    const query = vi.fn(async () => ({ rowCount: 0 }));
    const invoke = vi.fn();
    const target = createCollaborationOfficeTarget({
      pool: { query } as unknown as Pool,
      invoke
    });
    const result = await target.execute(command());
    expect(result).toMatchObject({
      outcome: 'failed',
      error: { code: 'office_collaboration_access_denied' }
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('uses sealed actor and a stable Document idempotency key across retries', async () => {
    const query = vi.fn(async () => ({ rowCount: 1, rows: [{ office_reviews: null }] }));
    const invoke = vi.fn(
      async (
        _context: OfficeInvocationContext,
        _operation: string,
        _body: string,
        _key: string
      ) => ({ documentId: 'office-document', version: 1 })
    );
    const target = createCollaborationOfficeTarget({
      pool: { query } as unknown as Pool,
      invoke
    });
    const first = await target.execute(command());
    const retry = await target.execute(command('attempt-2'));
    expect(first.outcome).toBe('succeeded');
    expect(retry.outcome).toBe('succeeded');
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[0]![0]).toMatchObject({
      actor: { tenantId: 'tenant-1', userId: 'user-1' },
      installationId: 'collaboration:inner-1',
      callId: 'call-1',
      turnId: 'attempt-1',
      source: 'model'
    });
    expect(invoke.mock.calls[0]![3]).toBe(invoke.mock.calls[1]![3]);
    expect(invoke.mock.calls[0]![3]).toMatch(/^office-[0-9a-f]{40}$/);
  });

  it('rejects an Agent release or plugin-shaped tool fact at the local target', async () => {
    const query = vi.fn();
    const invoke = vi.fn();
    const target = createCollaborationOfficeTarget({
      pool: { query } as unknown as Pool,
      invoke
    });
    const forged = command();
    const invocation = forged.input['invocation'] as Record<string, unknown>;
    invocation['agentReleaseId'] = 'published-agent-release';
    expect((await target.execute(forged)).outcome).toBe('failed');
    invocation['agentReleaseId'] = null;
    (invocation['tool'] as Record<string, unknown>)['plugin'] = { installationId: 'other' };
    expect((await target.execute(forged)).outcome).toBe('failed');
    (invocation['tool'] as Record<string, unknown>)['plugin'] = null;
    invocation['callId'] = 'different-call';
    expect((await target.execute(forged)).outcome).toBe('failed');
    expect(query).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('passes sealed reviews to writes and exposes only the selected source text to the model', async () => {
    const review = {
      documentId: 'office-document',
      version: 1,
      digest: 'a'.repeat(64),
      format: 'code',
      startCharacter: 0,
      endCharacter: 5
    };
    const query = vi.fn(async () => ({ rowCount: 1, rows: [{ office_reviews: [review] }] }));
    const invoke = vi.fn(async (_context: OfficeInvocationContext, operation: string) => ({
      documentId: 'office-document',
      version: operation === 'inspect' ? 1 : 2,
      digest: operation === 'inspect' ? 'a'.repeat(64) : 'b'.repeat(64),
      format: 'code',
      metadata: { kind: 'code', text: 'hello PRIVATE', startCharacter: 0, characterCount: 13 }
    }));
    const target = createCollaborationOfficeTarget({ pool: { query } as unknown as Pool, invoke });
    const write = command();
    write.input['operation'] = 'transact';
    write.input['arguments'] = { documentId: 'office-document', commands: '[]' };
    const writeResult = await target.execute(write);
    expect(writeResult.outcome).toBe('succeeded');
    expect(writeResult.output).toMatchObject({ metadata: { text: 'hello', partial: true } });
    expect(JSON.stringify(writeResult)).not.toContain('PRIVATE');
    expect(invoke.mock.calls[0]![0]).toMatchObject({ reviews: [review] });
    const read = command();
    read.input['operation'] = 'inspect';
    read.input['arguments'] = { documentId: 'office-document' };
    const readResult = await target.execute(read);
    expect(readResult.outcome).toBe('succeeded');
    expect(readResult.output).toMatchObject({ metadata: { text: 'hello', partial: true } });
    expect(JSON.stringify(readResult)).not.toContain('PRIVATE');
    expect(invoke.mock.calls[1]![0]).not.toHaveProperty('reviews');
  });

  it('denies a stale selection and keeps unselected Word paragraphs out of read and write receipts', async () => {
    const review = {
      documentId: 'office-document',
      version: 3,
      digest: 'c'.repeat(64),
      format: 'docx',
      blockId: 'p3'
    };
    const query = vi.fn(async () => ({ rowCount: 1, rows: [{ office_reviews: [review] }] }));
    const invoke = vi.fn(async (_context: OfficeInvocationContext, operation: string) => ({
      documentId: 'office-document',
      version: operation === 'inspect' ? 3 : 4,
      digest: operation === 'inspect' ? 'c'.repeat(64) : 'd'.repeat(64),
      format: 'docx',
      metadata: {
        kind: 'docx',
        blocks: [
          { blockId: 'p3', text: 'Selected heading' },
          { blockId: 'p2', text: 'Private paragraph' }
        ]
      }
    }));
    const target = createCollaborationOfficeTarget({ pool: { query } as unknown as Pool, invoke });
    const read = command();
    read.input['operation'] = 'inspect';
    read.input['arguments'] = { documentId: 'office-document' };
    const before = await target.execute(read);
    expect(before).toMatchObject({
      outcome: 'succeeded',
      output: { metadata: { blocks: [{ blockId: 'p3', text: 'Selected heading' }] } }
    });
    expect(JSON.stringify(before)).not.toContain('Private paragraph');
    const write = command();
    write.input['operation'] = 'transact';
    write.input['arguments'] = { documentId: 'office-document', commands: '[]' };
    const after = await target.execute(write);
    expect(after).toMatchObject({ outcome: 'succeeded', output: { version: 4 } });
    expect(JSON.stringify(after)).not.toContain('Private paragraph');
    invoke.mockImplementationOnce(async () => ({
      documentId: 'office-document',
      version: 4,
      digest: 'd'.repeat(64),
      format: 'docx',
      metadata: { kind: 'docx', blocks: [{ blockId: 'p3', text: 'Selected heading' }] }
    }));
    expect(await target.execute(read)).toMatchObject({
      outcome: 'failed',
      error: { code: 'review_scope_denied' }
    });
  });

  it('returns only sealed worksheet cells and refuses a target outside the selection', async () => {
    const review = {
      documentId: 'office-document',
      version: 2,
      digest: 'e'.repeat(64),
      format: 'xlsx',
      sheetId: 's1',
      cell: 'B2'
    };
    const query = vi.fn(async () => ({ rowCount: 1, rows: [{ office_reviews: [review] }] }));
    const invoke = vi.fn(
      async (_context: OfficeInvocationContext, _operation: string, _body: string) => ({
        documentId: 'office-document',
        version: 2,
        digest: 'e'.repeat(64),
        format: 'xlsx',
        metadata: {
          kind: 'xlsx',
          sheets: [
            {
              sheetId: 's1',
              name: '数据',
              cells: [
                { cell: 'A1', value: 'PRIVATE' },
                { cell: 'B2', value: 'selected' }
              ]
            },
            { sheetId: 's2', name: 'PRIVATE SHEET', cells: [{ cell: 'A1', value: 'PRIVATE' }] }
          ]
        }
      })
    );
    const target = createCollaborationOfficeTarget({ pool: { query } as unknown as Pool, invoke });
    const read = command();
    read.input['operation'] = 'inspect';
    read.input['arguments'] = { documentId: 'office-document' };
    const result = await target.execute(read);
    expect(result).toMatchObject({
      outcome: 'succeeded',
      output: {
        metadata: {
          kind: 'xlsx',
          partial: true,
          sheets: [{ sheetId: 's1', cells: [{ cell: 'B2', value: 'selected' }] }]
        }
      }
    });
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
    expect(JSON.parse(invoke.mock.calls[0]![2] as string)).toMatchObject({
      target: { sheetId: 's1', rowStart: 2, columnStart: 2, rowCount: 1, columnCount: 1 }
    });
    read.input['arguments'] = {
      documentId: 'office-document',
      target: { sheetId: 's1', cell: 'A1' }
    };
    expect(await target.execute(read)).toMatchObject({
      outcome: 'failed',
      error: { code: 'review_scope_denied' }
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('does not leak infrastructure error messages into Collaboration evidence', async () => {
    const target = createCollaborationOfficeTarget({
      pool: {
        query: vi.fn(async () => ({ rowCount: 1, rows: [{ office_reviews: null }] }))
      } as unknown as Pool,
      invoke: async () => {
        throw new Error('private database endpoint and credential text');
      }
    });
    const result = await target.execute(command());
    expect(result).toMatchObject({
      outcome: 'failed',
      error: { code: 'office_unavailable', message: 'office_unavailable' }
    });
    expect(JSON.stringify(result)).not.toContain('private database');
  });
});
