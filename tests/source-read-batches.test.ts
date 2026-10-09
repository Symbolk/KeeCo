import { Context } from '@keeco/cordis';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { SessionStore } from '@keeco/session';
import type { CallCorrelationRecord } from '@keeco/harness';
import {
  InMemoryDocumentStore,
  PgDocumentStore,
  DocumentHost,
  documentDigest
} from '@keeco/document';
import { PgSessionModelMessages, officeEvidenceAuthorizer } from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';

const actor = { tenantId: 'tenant', userId: 'owner' };

describe('bounded document revision metadata batches', () => {
  it('preserves positions, duplicate independence, owner isolation and all-or-failure semantics in memory', async () => {
    const store = new InMemoryDocumentStore();
    for (const version of [1, 2]) {
      const content = Buffer.from(`body ${version}`);
      await store.insertRevision(actor, {
        id: 'doc',
        version,
        content,
        digest: documentDigest(content),
        format: 'docx',
        sourceName: 'doc'
      });
    }
    const refs = [2, 1, 2].map((version) => ({ documentId: 'doc', version }));
    const result = await store.readRevisionMetadataMany(actor, refs);
    expect(result.map((row) => row.version)).toEqual([2, 1, 2]);
    expect(result[0]).toEqual(await store.readRevisionMetadata(actor, 'doc', 2));
    result[0]!.recordedAt.setTime(0);
    Object.assign(result[0]!.actor, { userId: 'changed' });
    expect(result[2]!.actor.userId).toBe('owner');
    expect(result[2]!.recordedAt.getTime()).toBeGreaterThan(0);
    await expect(
      store.readRevisionMetadataMany({ ...actor, userId: 'other' }, refs)
    ).rejects.toMatchObject({ code: 'document_not_found' });
    await expect(
      store.readRevisionMetadataMany(actor, [...refs, { documentId: 'missing', version: 1 }])
    ).rejects.toMatchObject({ code: 'document_not_found' });
    for (const version of [0, -1, 1.5, Infinity])
      await expect(
        store.readRevisionMetadataMany(actor, [{ documentId: 'doc', version }])
      ).rejects.toMatchObject({ code: 'document_invalid' });
    expect(await store.readRevisionMetadataMany(actor, [])).toEqual([]);
  });

  it('reads current heads positionally without materializing content, and respects host drain', async () => {
    const store = new InMemoryDocumentStore();
    for (const version of [1, 3, 2]) {
      const content = Buffer.from(`body ${version}`);
      await store.insertRevision(actor, {
        id: 'doc',
        version,
        content,
        digest: documentDigest(content),
        format: 'docx',
        sourceName: 'doc'
      });
    }
    const body = vi.spyOn(store, 'readDocument');
    const result = await store.readCurrentMetadataMany(actor, ['doc', 'doc']);
    expect(result.map((item) => item.version)).toEqual([3, 3]);
    expect(result[0]).toEqual(await store.readRevisionMetadata(actor, 'doc', 3));
    Object.assign(result[0]!.actor, { userId: 'changed' });
    result[0]!.recordedAt.setTime(0);
    expect(result[1]!.actor.userId).toBe('owner');
    expect(result[1]!.recordedAt.getTime()).toBeGreaterThan(0);
    expect(body).not.toHaveBeenCalled();
    await expect(
      store.readCurrentMetadataMany({ ...actor, userId: 'other' }, ['doc'])
    ).rejects.toMatchObject({ code: 'document_not_found' });
    await expect(store.readCurrentMetadataMany(actor, ['doc', 'missing'])).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await expect(store.readCurrentMetadataMany(actor, [''])).rejects.toMatchObject({
      code: 'document_invalid'
    });
    expect(await store.readCurrentMetadataMany(actor, [])).toEqual([]);
    let finish!: (value: []) => void;
    vi.spyOn(store, 'readCurrentMetadataMany').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const host = new DocumentHost(new Context(), store);
    const pending = host.store.readCurrentMetadataMany!(actor, []);
    await Promise.resolve();
    const close = host.close();
    expect(host.released).toBe(false);
    await expect(host.store.readCurrentMetadataMany!(actor, [])).rejects.toThrow('closed');
    finish([]);
    await pending;
    await close;
    expect(host.released).toBe(true);
  });

  it('bounds current PG metadata batches and rejects partial, invalid or reordered responses', async () => {
    const query = vi.fn(async (_sql: string, values: unknown[]) => ({
      rows: (values[2] as string[]).map((_, index) => ({
        ordinal: String(index + 1),
        version: '3',
        content_digest: 'a'.repeat(64),
        created_at: new Date(1)
      }))
    }));
    const store = new PgDocumentStore({ query } as unknown as Pool);
    const ids = Array.from({ length: 257 }, (_, i) => `doc-${i}`);
    const result = await store.readCurrentMetadataMany(actor, ids);
    expect(result.map((item) => item.documentId)).toEqual(ids);
    expect(result.every((item) => item.version === 3)).toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]![0]).not.toMatch(/\bcontent\b/);
    for (const rows of [
      [],
      [{ ordinal: '2', version: '3', content_digest: 'a'.repeat(64), created_at: new Date(1) }],
      [
        {
          ordinal: '1',
          version: '9007199254740992',
          content_digest: 'a'.repeat(64),
          created_at: new Date(1)
        }
      ]
    ]) {
      query.mockResolvedValueOnce({ rows });
      await expect(store.readCurrentMetadataMany(actor, ['doc'])).rejects.toMatchObject({
        code: 'document_invalid'
      });
    }
  });

  it('reads 257 exact revisions in two PG queries without fetching document bodies', async () => {
    const query = vi.fn(async (_sql: string, values: unknown[]) => ({
      rows: (values[3] as number[]).map((version, index) => ({
        ordinal: String(index + 1),
        version,
        content_digest: 'a'.repeat(64),
        created_at: new Date(1)
      }))
    }));
    const store = new PgDocumentStore({ query } as unknown as Pool);
    const refs = Array.from({ length: 257 }, (_, i) => ({
      documentId: `document-${i}`,
      version: i + 1
    }));
    const result = await store.readRevisionMetadataMany(actor, refs);
    expect(result.map(({ documentId, version }) => ({ documentId, version }))).toEqual(refs);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]![1].slice(0, 2)).toEqual(['tenant', 'owner']);
    expect((query.mock.calls[0]![1][2] as string[]).length).toBe(256);
    expect(query.mock.calls[0]![0]).not.toMatch(/\bcontent\b/);
    await store.readRevisionMetadataMany(actor, []);
    expect(query).toHaveBeenCalledTimes(2);
    query.mockResolvedValueOnce({
      rows: [{ ordinal: '1', version: 2, content_digest: 'a'.repeat(64), created_at: new Date(1) }]
    });
    await expect(store.readRevisionMetadataMany(actor, refs.slice(0, 1))).rejects.toMatchObject({
      code: 'document_invalid'
    });
  });

  it('preserves host admission and drain around the optional batch capability', async () => {
    const store = new InMemoryDocumentStore();
    let finish!: (value: []) => void;
    vi.spyOn(store, 'readRevisionMetadataMany').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const host = new DocumentHost(new Context(), store);
    const pending = host.store.readRevisionMetadataMany!(actor, []);
    await Promise.resolve();
    const close = host.close();
    expect(host.released).toBe(false);
    await expect(host.store.readRevisionMetadataMany!(actor, [])).rejects.toThrow('closed');
    finish([]);
    await pending;
    await close;
    expect(host.released).toBe(true);
  });

  it('uses batch evidence and still denies source scope changes or misbound metadata', async () => {
    const f = await evidenceFixture();
    const query = vi.fn(async () => ({
      rows: [{ document_references: null as unknown }],
      rowCount: 1
    }));
    const metadata = {
      actor,
      documentId: 'document',
      version: 2,
      digest: 'a'.repeat(64),
      recordedAt: new Date(1)
    };
    const readRevisionMetadata = vi.fn(async () => metadata);
    const readRevisionMetadataMany = vi.fn(async () => [metadata, { ...metadata }]);
    const authorize = officeEvidenceAuthorizer({ query } as unknown as Pool, {
      readRevisionMetadata,
      readRevisionMetadataMany
    });
    expect(await authorize(f.run, [f.evidence, f.evidence])).toEqual([true, true]);
    expect(readRevisionMetadata).not.toHaveBeenCalled();
    expect(readRevisionMetadataMany).toHaveBeenCalledTimes(1);
    readRevisionMetadataMany.mockResolvedValueOnce([
      metadata,
      { ...metadata, documentId: 'other' }
    ]);
    expect(await authorize(f.run, [f.evidence, f.evidence])).toEqual([true, false]);
    query
      .mockResolvedValueOnce({ rows: [{ document_references: null }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await authorize(f.run, [f.evidence, f.evidence])).toEqual([false, false]);
    readRevisionMetadataMany.mockResolvedValueOnce([]);
    await expect(authorize(f.run, [f.evidence])).rejects.toThrow('metadata_incomplete');
  });
});

describe('selected multi-Run context reads', () => {
  function fixture() {
    let body = 'original';
    const query = vi.fn(async (sql: string, args: unknown[]) => {
      if (sql.startsWith('SELECT id'))
        return {
          rows:
            args[1] === 'tenant' && args[2] === 'session'
              ? (args[0] as string[])
                  .filter((id) => id.startsWith('allowed-'))
                  .map((id) => ({ id }))
              : []
        };
      return {
        rows: (args[0] as string[]).map((runId, index) => ({
          runId,
          id: (args[1] as string[])[index],
          kind: 'tool',
          status: 'succeeded',
          capabilityId: 'tool',
          input: { toolCallId: `provider-${runId}`, rawArguments: '{}' },
          result: { body },
          error: null,
          updatedAt: new Date(1)
        }))
      };
    });
    const loadCorrelations = vi.fn(async (): Promise<readonly CallCorrelationRecord[]> => []);
    const loadCorrelationsBatch = vi.fn(
      async (
        _calls: readonly { runId: string; callId: string }[]
      ): Promise<readonly CallCorrelationRecord[]> => []
    );
    const messages = new PgSessionModelMessages(
      { query } as unknown as Pool,
      { loadCorrelations, loadCorrelationsBatch },
      {} as SessionStore
    );
    return {
      messages,
      query,
      loadCorrelations,
      loadCorrelationsBatch,
      update: () => {
        body = 'new';
      }
    };
  }

  it('coalesces concurrent reads across Runs into bounded chunks and excludes unauthorized and unselected pairs', async () => {
    const h = fixture();
    const calls = Array.from({ length: 257 }, (_, i) => ({
      runId: `allowed-${i}`,
      callId: `call-${i}`
    }));
    const reader = h.messages.createContextReader('tenant', 'session', [
      ...calls,
      calls[0]!,
      { runId: 'foreign', callId: 'forbidden' }
    ]);
    const result = await Promise.all(calls.map((call) => reader.getCall(call.runId, call.callId)));
    expect(result).toHaveLength(257);
    expect(result.every((entry) => entry !== null)).toBe(true);
    expect(h.query).toHaveBeenCalledTimes(4);
    expect(h.loadCorrelationsBatch).toHaveBeenCalledTimes(2);
    expect(h.loadCorrelations).not.toHaveBeenCalled();
    expect(h.loadCorrelationsBatch.mock.calls.flatMap(([calls]) => calls)).toEqual(calls);
    expect(await reader.getCall('foreign', 'forbidden')).toBeNull();
    expect(await reader.getCall('allowed-0', 'unselected')).toBeNull();
    expect(
      await h.messages.createContextReader('tenant', 'session', []).getCall('allowed-0', 'call-0')
    ).toBeNull();
    expect(h.query).toHaveBeenCalledTimes(4);
  });

  it('reads fresh authority and receipts in each new snapshot and preserves native precedence', async () => {
    const h = fixture(),
      calls = [{ runId: 'allowed-run', callId: 'call' }];
    expect(
      await h.messages
        .createContextReader('tenant', 'session', calls)
        .getCall('allowed-run', 'call')
    ).toMatchObject({ result: { body: 'original' } });
    h.update();
    expect(
      await h.messages
        .createContextReader('tenant', 'session', calls)
        .getCall('allowed-run', 'call')
    ).toMatchObject({ result: { body: 'new' } });
    expect(
      await h.messages.createContextReader('other', 'session', calls).getCall('allowed-run', 'call')
    ).toBeNull();
    expect(
      await h.messages.createContextReader('tenant', 'other', calls).getCall('allowed-run', 'call')
    ).toBeNull();
    h.loadCorrelationsBatch.mockResolvedValueOnce([
      {
        runId: 'allowed-run',
        callId: 'call',
        attemptId: 'active',
        providerOrTool: 'tool',
        kind: 'tool',
        dispatchState: 'in-flight'
      }
    ]);
    expect(
      await h.messages
        .createContextReader('tenant', 'session', calls)
        .getCall('allowed-run', 'call')
    ).toBeNull();
  });

  it('rejects malformed batch adapters instead of borrowing another Run receipt', async () => {
    const h = fixture(),
      calls = [{ runId: 'allowed-run', callId: 'call' }];
    h.loadCorrelationsBatch.mockResolvedValueOnce([
      { runId: 'other', callId: 'call', attemptId: 'bad', providerOrTool: 'tool' }
    ]);
    await expect(
      h.messages.createContextReader('tenant', 'session', calls).getCall('allowed-run', 'call')
    ).rejects.toThrow('batch_mismatch');
  });
});
