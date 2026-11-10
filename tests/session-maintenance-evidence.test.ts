import { historyContentDigest, sessionToolEvidence } from '@keeco/agent-runtime';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { describe, expect, it, vi } from 'vitest';
import {
  SessionEvidenceReader,
  authorizeSessionMaintenanceEvidenceCopy,
  assertSessionMaintenanceEvidenceScope,
  type SessionMaintenanceSourceRequest,
  type SessionMaintenanceEvidenceScope
} from '@keeco/execution-plane';
import { sessionItemEvidence } from '@keeco/plugins/builtin/sessions';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture() {
  const f = await evidenceFixture();
  const request: SessionMaintenanceSourceRequest = {
    purpose: 'session-compaction',
    principal: structuredClone(f.run.input.principal!),
    sessionId: 'session',
    audience: 'members',
    snapshotDigest: 'original',
    sections: [f.section]
  };
  const authorize = vi.fn(
    async (
      _request: SessionMaintenanceSourceRequest,
      entries: readonly unknown[],
      _signal?: AbortSignal,
      _scope?: SessionMaintenanceEvidenceScope
    ) => entries.map(() => true as const)
  );
  const reader = new SessionEvidenceReader({
    store: f.store,
    messages: f.messages,
    authorizeSources: async () => {
      throw new Error('must-not-borrow-a-run');
    },
    authorizeMaintenanceSources: authorize
  });
  async function summary() {
    await f.store.foldItemEvent(f.scope, 'session', {
      itemId: 'compaction:1',
      kind: 'notice',
      parentItemId: null,
      audience: 'members',
      throughSeq: 1,
      now: new Date(1),
      payload: {
        compacted: true,
        automatic: true,
        summary: 'Retained Data',
        throughSeq: 1,
        sourceInputSeq: 1,
        sourceDigest: 'original',
        summaryProvenance: {
          version: 'keeco-session-summary-provenance-v1',
          sourceDigest: 'original',
          sources: [
            {
              kind: 'tool',
              runId: f.evidence.runId,
              callId: f.evidence.callId,
              reference: f.evidence.reference,
              digest: f.evidence.digest,
              tool: f.evidence.tool
            }
          ]
        }
      }
    });
    const [item] = await f.store.listItems(f.scope, 'session', {
      afterSeq: -1,
      limit: 2,
      itemIds: ['compaction:1']
    });
    request.sections = [
      {
        role: 'summary',
        inputId: null,
        text: 'Retained Data',
        summarySource: {
          sessionId: 'session',
          itemId: 'compaction:1',
          fingerprint: sessionItemEvidence(item!).fingerprint
        }
      }
    ];
  }
  return { ...f, request, reader, authorize, summary };
}

describe('original Session maintenance source access', () => {
  it('accepts a stable shared audience regardless of membership query order', async () => {
    const f = await fixture();
    await f.store.addMembership({
      tenantId: 'tenant',
      sessionId: 'session',
      principalType: 'human',
      principalId: newEntityId(),
      role: 'viewer',
      historyGrant: true,
      now: new Date()
    });
    const original = f.store.listMemberships.bind(f.store);
    let reads = 0;
    vi.spyOn(f.store, 'listMemberships').mockImplementation(async (...args) => {
      const members = await original(...args);
      return ++reads % 2 ? members : members.reverse();
    });
    await f.reader.validateMaintenance(f.request);
    expect(reads).toBeGreaterThan(1);
  });
  it.each(['authorizer', 'trace-tail'] as const)(
    'rejects a changed recipient audience during the %s window',
    async (window) => {
      const f = await fixture();
      const join = () =>
        f.store.addMembership({
          tenantId: 'tenant',
          sessionId: 'session',
          principalType: 'human',
          principalId: newEntityId(),
          role: 'viewer',
          historyGrant: true,
          now: new Date()
        });
      f.authorize.mockImplementation(async () => {
        if (window === 'authorizer') await join();
        else
          f.getCall.mockImplementationOnce(async () => {
            await join();
            return structuredClone(f.trace);
          });
        return [true];
      });
      await expect(f.reader.validateMaintenance(f.request)).rejects.toThrow();
    }
  );
  async function dependencyFixture() {
    const f = await fixture();
    const fold = { ...f.fold, itemId: `native-call:${f.trace.runId}:${f.trace.callId}` };
    await f.store.foldItemEvent(f.scope, 'session', fold);
    const section = {
      ...f.section,
      text: JSON.stringify({ traceReference: fold.itemId, trace: f.trace, truncated: false })
    };
    f.run.input.sessionContext!.sections = [section];
    f.request.sections = [section];
    const evidence = sessionToolEvidence([section])[0]!;
    return { ...f, fold, section, evidence };
  }

  it.each(['historical', 'session-copy', 'index'] as const)(
    'authenticates a sealed %s copy through the maintenance ledger with legacy canonical bytes',
    async (mode) => {
      const f = await dependencyFixture();
      // The older Session producer sorted nested JSON keys. Keep that stored representation.
      const sorted = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(sorted);
        if (value && typeof value === 'object')
          return Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, item]) => [key, sorted(item)])
          );
        return value;
      };
      const sourceSection = {
        ...f.section,
        text: JSON.stringify(sorted(JSON.parse(f.section.text)))
      };
      f.run.input.sessionContext!.sections = [sourceSection];
      const source = sessionToolEvidence([sourceSection])[0]!;
      const parameters =
        mode === 'index'
          ? { part: 'index' }
          : mode === 'historical'
            ? { callId: source.callId, part: 'result', offset: 1, maxCharacters: 12 }
            : {
                reference: source.reference,
                digest: source.digest,
                part: 'receipt',
                offset: 1,
                maxCharacters: 12
              };
      const originalReader = new SessionEvidenceReader({
        store: f.store,
        messages: f.messages,
        authorizeSources: async (_run, entries) => entries.map(() => true)
      });
      const value =
        mode === 'index'
          ? { part: 'index', rangeUnit: 'entries', offset: 0, calls: [], nextOffset: null }
          : mode === 'historical'
            ? (await originalReader.readCallResult(f.run, parameters))!
            : {
                reference: source.reference,
                digest: source.digest,
                part: 'receipt',
                contentDigest: historyContentDigest(source.content),
                offsetUnit: 'utf16-code-units',
                offset: 1,
                content: source.content.slice(1, 13),
                totalCharacters: source.content.length,
                nextOffset: 13
              };
      const tool = mode === 'session-copy' ? 'session.evidence.read' : 'agent.result';
      const copy = {
        callId: 'copy',
        tool,
        arguments: { encoding: 'recorded-json' as const, content: JSON.stringify(parameters) },
        result: { encoding: 'stored-json' as const, content: JSON.stringify(value) }
      };
      const copyTrace = {
        runId: f.run.id,
        callId: copy.callId,
        tool,
        outcome: 'succeeded',
        result: value,
        invocation: { id: copy.callId, name: tool, arguments: copy.arguments.content }
      };
      const reference = `native-call:${f.run.id}:${copy.callId}`;
      await f.store.foldItemEvent(f.scope, 'session', {
        ...f.fold,
        itemId: reference,
        payload: { ...f.fold.payload, runId: f.run.id, callId: copy.callId, tool }
      });
      f.request.sections = [
        {
          ...f.section,
          text: JSON.stringify({ traceReference: reference, trace: copyTrace, truncated: false })
        }
      ];
      const leaf = vi.fn(async () => true as const);
      const runs = {
        getHistorySource: async (id: string) => (id === f.run.id ? structuredClone(f.run) : null),
        readToolEvidence: async (runId: string, id: string) =>
          runId === f.run.id && id === copy.callId ? structuredClone(copy) : null
      };
      const reader: SessionEvidenceReader = new SessionEvidenceReader({
        store: f.store,
        messages: {
          createContextReader: () => ({
            getCall: async (runId: string, id: string) =>
              runId === f.run.id && id === copy.callId
                ? structuredClone(copyTrace)
                : structuredClone(f.trace),
            getMessage: async () => null
          })
        },
        authorizeSources: async () => {
          throw new Error('maintenance_must_not_borrow_run');
        },
        authorizeMaintenanceSources: async (request, entries, signal, scope, ancestry) =>
          Promise.all(
            entries.map(async (entry) => {
              assertSessionMaintenanceEvidenceScope(scope, request, entry);
              return entry.tool === 'session.office'
                ? leaf()
                : authorizeSessionMaintenanceEvidenceCopy(
                    request,
                    entry,
                    { runs, reader: () => reader },
                    (sourceTool) => sourceTool === 'session.office',
                    signal,
                    scope,
                    ancestry
                  );
            })
          )
      });
      await reader.validateMaintenance(f.request);
      expect(leaf).toHaveBeenCalledTimes(mode === 'index' ? 0 : 1);
      // Even a ledger-consistent injected page/index is not an authenticated original copy.
      Object.assign(value, { content: 'injected' });
      copy.result.content = JSON.stringify(value);
      f.request.sections[0]!.text = JSON.stringify({
        traceReference: reference,
        trace: copyTrace,
        truncated: false
      });
      await expect(reader.validateMaintenance(f.request)).rejects.toThrow();
    }
  );

  it('resolves a maintenance dependency through the original Session and preserves its scope', async () => {
    const f = await dependencyFixture();
    const original = structuredClone(f.request);
    f.authorize.mockImplementation(async (request, entries, _signal, scope) => {
      expect(request).toEqual(original);
      assertSessionMaintenanceEvidenceScope(scope, request, f.evidence);
      return entries.map(() => true as const);
    });
    expect(await f.reader.readMaintenanceDependency(f.request, f.evidence)).toEqual(f.evidence);
    expect(f.request).toEqual(original);
    expect(f.authorize.mock.calls[0]![3]!.active).toBe(false);
  });

  it.each(['private', 'history', 'ambiguous', 'missing', 'wrong-run'] as const)(
    'rejects %s maintenance dependency before reading protected trace bytes',
    async (mode) => {
      const f = await dependencyFixture();
      if (mode === 'private')
        await f.store.foldItemEvent(f.scope, 'session', {
          ...f.fold,
          audience: 'owner',
          throughSeq: 1
        });
      if (mode === 'history') {
        const member = f.core.memberships.get('session|human|owner')!;
        member.historyGrant = false;
        member.historyFromInputSeq = 2;
      }
      if (mode === 'ambiguous')
        await f.store.foldItemEvent(f.scope, 'session', {
          ...f.fold,
          itemId: `call:${f.evidence.callId}`
        });
      const locator = {
        runId: mode === 'wrong-run' ? 'other' : f.evidence.runId,
        callId: mode === 'missing' ? 'absent' : f.evidence.callId
      };
      await expect(f.reader.readMaintenanceDependency(f.request, locator)).rejects.toThrow();
      expect(f.getCall).not.toHaveBeenCalled();
      expect(f.authorize).not.toHaveBeenCalled();
    }
  );

  it.each(['item', 'trace', 'cancel', 'owner'] as const)(
    'rechecks %s after maintenance dependency authorization',
    async (mode) => {
      const f = await dependencyFixture();
      const controller = new AbortController();
      f.authorize.mockImplementation(async () => {
        if (mode === 'item')
          await f.store.foldItemEvent(f.scope, 'session', {
            ...f.fold,
            throughSeq: 1,
            payload: { ...f.fold.payload, tool: 'changed' }
          });
        if (mode === 'trace') Object.assign(f.trace, { result: { text: 'changed' } });
        if (mode === 'cancel') controller.abort(new Error('maintenance-aborted'));
        if (mode === 'owner') f.core.memberships.get('session|human|owner')!.role = 'viewer';
        return [true];
      });
      await expect(
        f.reader.readMaintenanceDependency(f.request, f.evidence, controller.signal)
      ).rejects.toThrow();
    }
  );

  it.each([
    ['result', false],
    ['arguments', false],
    ['result', true],
    ['arguments', true]
  ] as const)(
    'rebuilds historical %s pages using the original representation (canonical=%s)',
    async (part, canonical) => {
      const f = await dependencyFixture();
      if (canonical) {
        const sorted = (value: unknown): unknown => {
          if (Array.isArray(value)) return value.map(sorted);
          if (value && typeof value === 'object')
            return Object.fromEntries(
              Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([key, item]) => [key, sorted(item)])
            );
          return value;
        };
        f.run.input.sessionContext!.sections = [
          { ...f.section, text: JSON.stringify(sorted(JSON.parse(f.section.text))) }
        ];
      }
      const originalReader = new SessionEvidenceReader({
        store: f.store,
        messages: f.messages,
        authorizeSources: async (_run, entries) => entries.map(() => true)
      });
      const input = { callId: f.evidence.callId, part, offset: 3, maxCharacters: 19 };
      const original = await originalReader.readCallResult(f.run, input);
      expect(original).toMatchObject({ historical: true, sourceRunId: f.evidence.runId });
      expect(await f.reader.readMaintenanceCallResult(f.request, f.run, input)).toEqual(original);
      f.authorize.mockImplementation(async () => {
        throw new Error('session_maintenance_source_denied');
      });
      await expect(f.reader.readMaintenanceCallResult(f.request, f.run, input)).rejects.toThrow(
        'session_maintenance_source_denied'
      );
    }
  );

  it('uses current owner and original receipts without manufacturing or borrowing a Run', async () => {
    const f = await fixture();
    await f.reader.validateMaintenance(f.request);
    expect(f.authorize).toHaveBeenCalledOnce();
    expect(f.authorize.mock.calls[0]![0]).not.toHaveProperty('id');
    expect(f.authorize.mock.calls[0]![1]).toEqual([f.evidence]);
  });
  it('keeps original proof scoped to the authorizer and closes it before return', async () => {
    const f = await fixture();
    let proof: SessionMaintenanceEvidenceScope | undefined;
    let disposed = false;
    f.authorize.mockImplementation(async (request, entries, _signal, scope) => {
      proof = scope;
      assertSessionMaintenanceEvidenceScope(scope, request, f.evidence);
      scope!.onDispose(() => {
        disposed = true;
      });
      return entries.map(() => true as const);
    });
    await f.reader.validateMaintenance(f.request);
    expect(disposed).toBe(true);
    expect(proof!.active).toBe(false);
    expect(() => assertSessionMaintenanceEvidenceScope(proof, f.request, f.evidence)).toThrow();
  });
  it.each([
    'member',
    'workspace',
    'history',
    'private',
    'trace',
    'caller',
    'item',
    'revoked',
    'missing-owner'
  ] as const)('refuses %s without accepting plain history as a grant', async (mode) => {
    const f = await fixture();
    if (mode === 'member') f.core.memberships.get('session|human|owner')!.role = 'viewer';
    if (mode === 'workspace')
      f.request.principal = { ...f.request.principal, workspaceId: 'other' };
    if (mode === 'history') {
      const member = f.core.memberships.get('session|human|owner')!;
      member.historyGrant = false;
      member.historyFromInputSeq = 2;
    }
    if (mode === 'private')
      await f.store.foldItemEvent(f.scope, 'session', {
        ...f.fold,
        audience: 'owner',
        throughSeq: 1
      });
    if (mode === 'trace') Object.assign(f.trace, { result: 'changed' });
    if (mode === 'caller')
      f.authorize.mockImplementation(async () => {
        f.request.sessionId = 'other';
        return [true];
      });
    if (mode === 'item')
      f.authorize.mockImplementation(async () => {
        await f.store.foldItemEvent(f.scope, 'session', {
          ...f.fold,
          throughSeq: 1,
          payload: { ...f.fold.payload, tool: 'other' }
        });
        return [true];
      });
    if (mode === 'revoked')
      f.authorize.mockImplementation(async () => {
        throw new Error('original-resource-revoked');
      });
    const reader =
      mode === 'missing-owner'
        ? new SessionEvidenceReader({
            store: f.store,
            messages: f.messages,
            authorizeSources: async () => []
          })
        : f.reader;
    await expect(reader.validateMaintenance(f.request)).rejects.toThrow();
  });
  it('recovers the original source behind an automatic summary and honors current denial', async () => {
    const f = await fixture();
    await f.summary();
    await f.reader.validateMaintenance(f.request);
    expect(f.authorize.mock.calls[0]![1]).toEqual([f.evidence]);
    f.authorize.mockImplementation(async () => {
      throw new Error('original-resource-revoked');
    });
    await expect(f.reader.validateMaintenance(f.request)).rejects.toThrow(
      'original-resource-revoked'
    );
  });
  it.each(['returned', 'aborted'] as const)(
    'refuses detached SQLite writes after the source callback is %s',
    async (ending) => {
      const directory = await mkdtemp(join(tmpdir(), 'keeco-maintenance-source-scope-'));
      const db = await SqliteDatabase.open(join(directory, 'owner.sqlite'));
      try {
        await db.query('CREATE TABLE effects(value TEXT)');
        const f = await fixture();
        const controller = new AbortController();
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
          release = resolve;
        });
        let child!: Promise<unknown>;
        f.authorize.mockImplementation(async (request, entries, _signal, scope) => {
          assertSessionMaintenanceEvidenceScope(scope, request, f.evidence);
          expect(() =>
            assertSessionMaintenanceEvidenceScope({ ...scope! }, request, f.evidence)
          ).toThrow();
          child = db
            .withLifecycleCommitGuard(scope!, async () => {
              await wait;
              return db.query("INSERT INTO effects VALUES('escaped')");
            })
            .then(
              () => 'unexpected-write',
              (error: unknown) => error
            );
          if (ending === 'aborted') controller.abort(new Error('maintenance-aborted'));
          return entries.map(() => true as const);
        });
        if (ending === 'aborted')
          await expect(f.reader.validateMaintenance(f.request, controller.signal)).rejects.toThrow(
            'maintenance-aborted'
          );
        else await f.reader.validateMaintenance(f.request);
        release();
        expect(await child).toBeInstanceOf(Error);
        expect((await db.query('SELECT * FROM effects')).rows).toEqual([]);
      } finally {
        await db.close();
        await rm(directory, { recursive: true, force: true });
      }
    }
  );

  it('authenticates Session-owned historical plan facts against the original call without a resource grant', async () => {
    const f = await fixture();
    const steps = [{ text: 'Original pending task', status: 'in_progress' }];
    Object.assign(f.trace, { tool: 'agent.plan', result: { value: { steps } } });
    Object.assign(f.trace.invocation, { name: 'agent.plan' });
    await f.store.foldItemEvent(f.scope, 'session', {
      ...f.fold,
      throughSeq: 1,
      payload: { ...f.fold.payload, tool: 'agent.plan' }
    });
    const plan = {
      historicalPlan: { runId: f.trace.runId, callId: f.trace.callId, steps },
      traceReference: f.evidence.reference
    };
    f.request.sections = [{ role: 'notice', inputId: null, text: JSON.stringify(plan) }];
    const reader = new SessionEvidenceReader({
      store: f.store,
      messages: f.messages,
      authorizeSources: async () => []
    });
    await expect(reader.validateMaintenance(f.request)).resolves.toBeUndefined();
    steps[0]!.text = 'Forged fact';
    f.request.sections = [{ role: 'notice', inputId: null, text: JSON.stringify(plan) }];
    Object.assign(f.trace, {
      result: { value: { steps: [{ text: 'Original pending task', status: 'in_progress' }] } }
    });
    await expect(reader.validateMaintenance(f.request)).rejects.toThrow();
  });

  it.each(['trace-first', 'trace-last', 'summary'] as const)(
    'does not let an exact plan wrapper authorize complete material in %s',
    async (mode) => {
      const f = await fixture();
      const steps = [{ text: 'Original task', status: 'in_progress' }];
      Object.assign(f.trace, {
        tool: 'agent.plan',
        result: { value: { steps, privateMetadata: 'original resource material' } }
      });
      Object.assign(f.trace.invocation, { name: 'agent.plan' });
      await f.store.foldItemEvent(f.scope, 'session', {
        ...f.fold,
        throughSeq: 1,
        payload: { ...f.fold.payload, tool: 'agent.plan' }
      });
      const wrapper = {
        role: 'notice' as const,
        inputId: null,
        text: JSON.stringify({
          historicalPlan: { runId: f.trace.runId, callId: f.trace.callId, steps },
          traceReference: f.evidence.reference
        })
      };
      const full = {
        role: 'notice' as const,
        inputId: null,
        text: JSON.stringify({
          traceReference: f.evidence.reference,
          trace: f.trace,
          truncated: false
        })
      };
      const reader = new SessionEvidenceReader({
        store: f.store,
        messages: f.messages,
        authorizeSources: async () => []
      });
      if (mode === 'summary') {
        const entry = sessionToolEvidence([full])[0]!;
        await f.store.foldItemEvent(f.scope, 'session', {
          itemId: 'compaction:1',
          kind: 'notice',
          parentItemId: null,
          audience: 'members',
          throughSeq: 2,
          now: new Date(2),
          payload: {
            compacted: true,
            automatic: true,
            summary: 'Full derived material',
            sourceInputSeq: 1,
            sourceDigest: 'original',
            summaryProvenance: {
              version: 'keeco-session-summary-provenance-v1',
              sourceDigest: 'original',
              sources: [
                {
                  kind: 'tool',
                  reference: entry.reference,
                  digest: entry.digest,
                  runId: entry.runId,
                  callId: entry.callId,
                  tool: entry.tool
                }
              ]
            }
          }
        });
        const [item] = await f.store.listItems(f.scope, 'session', {
          afterSeq: -1,
          limit: 2,
          itemIds: ['compaction:1']
        });
        f.request.sections = [
          wrapper,
          {
            role: 'summary',
            inputId: null,
            text: 'Full derived material',
            summarySource: {
              sessionId: 'session',
              itemId: 'compaction:1',
              fingerprint: sessionItemEvidence(item!).fingerprint
            }
          }
        ];
      } else f.request.sections = mode === 'trace-first' ? [full, wrapper] : [wrapper, full];
      await expect(reader.validateMaintenance(f.request)).rejects.toThrow(
        'session_maintenance_source_denied'
      );
    }
  );

  it('allows owner-only source material only for the owner audience', async () => {
    const f = await fixture();
    f.request.audience = 'owner';
    await f.store.foldItemEvent(f.scope, 'session', {
      ...f.fold,
      audience: 'owner',
      throughSeq: 1
    });
    await expect(f.reader.validateMaintenance(f.request)).resolves.toBeUndefined();
  });
});
