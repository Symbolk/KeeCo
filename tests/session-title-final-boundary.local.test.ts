import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import {
  CapabilityPermissions,
  SessionTitleGeneration,
  SqliteApplicationPermissionDeclarations,
  SqliteCapabilityPermissionStorage,
  type SessionTitleSourceFact
} from '@keeco/execution-plane';
import {
  DEFAULT_SESSION_TITLE,
  SessionTitles,
  SqliteSessionStore
} from '@keeco/plugins/builtin/sessions';
import { unavailableSessionRunPorts } from '@keeco/plugins/composition';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import {
  createSessionTitleDispatchGuard,
  sessionTitlePublicationOf,
  sessionTitleRenameOf,
  sessionTitleSourceSnapshotStatements
} from '../apps/api/src/session-application-policy.js';

// Task8 §4 final boundary (2026-11-01 root decision): the background title
// dispatch authorization must keep the derived source reading position valid
// through the read-consumer fence — the fence rechecks the SOURCE
// session/membership state the derivation consumed, not only the application
// policy row — and publication after the model await must revalidate the
// ACTUAL source evidence with current read/source authority and commit
// through the original manage/CAS rename, fenced by the same intervals.
// Everything here is the real authority local-entry composes: real isolated
// SQLite, real local-owner identity, real agent-runtime schema, real
// SqliteSessionStore mutations, real SqliteCapabilityPermissionStorage +
// CapabilityPermissions with a real sessions application policy. The only
// double is the deterministic model transport (AGENTS: permitted for
// authority/protocol, never real model acceptance) and the late-mutation
// timing injected through the product composition parameters (readInterval,
// the store's own renameSession) — never a reimplemented authority.
const SESSION_DEFINITIONS = ['read', 'create', 'send', 'manage'].map((operation) => ({
  id: `sessions.${operation}`,
  capability: `sessions.${operation}`,
  title: `会话${operation}`,
  description: `会话${operation}`,
  domain: '会话与消息',
  sideEffect: operation === 'read' ? ('none' as const) : ('idempotent' as const),
  schema: { type: 'object', properties: {} },
  registered: true
}));

async function composition() {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-title-boundary-'));
  // The body captures a CONST narrowed reference (closures in productGuard
  // outlive the assignment statement); the mutable handle exists only so a
  // setup failure can still close what was opened.
  let opened: SqliteDatabase | undefined;
  try {
    const database = await SqliteDatabase.open(join(directory, 'data.db'));
    opened = database;
    const owner = await ensureTestLocalOwner(database);
    // The real agent-runtime schema first: the permission storage's own
    // migrations reference agent_runs, exactly as in the product composition.
    const runs = await SqliteRunStore.open(database);
    const permissionStorage = await SqliteCapabilityPermissionStorage.open(database, runs);
    const itemId = newEntityId();
    const declarations = await SqliteApplicationPermissionDeclarations.open(
      database,
      runs,
      async () => null,
      { ownerId: owner.ownerId, itemId, domain: 'sessions' }
    );
    const permissions = new CapabilityPermissions(permissionStorage, () =>
      SESSION_DEFINITIONS.map((definition) => ({ ...definition }))
    );
    permissions.attachApplications(declarations);
    const store = new SqliteSessionStore(database, unavailableSessionRunPorts().binding);
    await store.initialize();
    const now = () => new Date();
    const session = await store.createSession({
      sessionId: newEntityId(),
      tenantId: owner.tenantId,
      workspaceId: 'default',
      ownerType: 'human',
      ownerId: owner.userId,
      title: DEFAULT_SESSION_TITLE,
      now: now()
    });
    // A second active owner so the initiating owner's own membership can be
    // legitimately removed and re-added (the original last-owner fence stays).
    const coOwnerId = newEntityId();
    await store.addMembership({
      sessionId: session.id,
      tenantId: owner.tenantId,
      principalType: 'human',
      principalId: coOwnerId,
      role: 'owner',
      historyGrant: true,
      now: now()
    });
    const appKey = `application:${itemId}`;
    const setMode = async (capability: string, mode: 'allow' | 'deny') => {
      // The same digest discipline the settings route enforces: the target's
      // definitionDigest comes from the real snapshot, never a placeholder.
      const current = (await permissions.snapshot(owner.userId, appKey)).capabilities.find(
        (c) => c.id === capability
      )!;
      await permissions.setMode(
        owner.userId,
        {
          capability,
          revision: current.settingsRevision,
          definitionDigest: current.definitionDigest
        },
        mode,
        appKey
      );
    };
    // Original store authority: remove + re-add is the only history-narrowing
    // path, and every membership mutation bumps sessions.policy_revision.
    const narrowInitiator = async (historyFromInputSeq: number) => {
      const removed = await store.removeMembership(
        { tenantId: owner.tenantId },
        session.id,
        'human',
        owner.userId,
        now()
      );
      expect(removed.outcome).toBe('removed');
      await store.addMembership({
        sessionId: session.id,
        tenantId: owner.tenantId,
        principalType: 'human',
        principalId: owner.userId,
        role: 'owner',
        historyGrant: false,
        historyFromInputSeq,
        now: now()
      });
    };
    const titles = new SessionTitles({ store });
    const evidence = (
      inputs: readonly { inputSeq: number | null; audience: SessionTitleSourceFact['audience'] }[]
    ) => ({
      inputs,
      output: null
    });
    const renameEvents = async () =>
      (await store.listEvents({ tenantId: owner.tenantId }, session.id, { afterSeq: -1 })).events
        .filter((event) => event.type === 'session.renamed')
        .map((event) => event.payload as { title: string; source: string });
    // The product wiring under test: exactly what local-entry constructs.
    const productGuard = (inject?: () => Promise<void>) =>
      createSessionTitleDispatchGuard({
        permissions,
        store,
        readInterval: inject
          ? async <T>(task: () => Promise<T>) =>
              database.withReadConsumerGuard(async () => {
                const result = await task();
                await inject();
                return result;
              })
          : (task) => database.withReadConsumerGuard(task),
        snapshotStatements: sessionTitleSourceSnapshotStatements,
        enlistStatements: (statements, task) => database.withCommitGuard(statements, task)
      });
    return {
      database,
      directory,
      owner,
      permissions,
      store,
      titles,
      session,
      setMode,
      narrowInitiator,
      evidence,
      renameEvents,
      productGuard,
      close: async () => {
        await database.close();
        await rm(directory, { recursive: true, force: true });
      }
    };
  } catch (error) {
    // A setup failure must not leave the isolated root behind (root
    // observation 2026-11-01: three abandoned temp dirs from the RED run).
    try {
      await opened?.close();
    } catch {
      // closing an already-failed database is best-effort cleanup only
    }
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

it('refuses dispatch when member history is narrowed between the source read and the final fence', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    const guard = h.productGuard(() => h.narrowInitiator(9));
    const denied = await guard.denied({
      tenantId: h.owner.tenantId,
      userId: h.owner.userId,
      sourceSessionId: h.session.id,
      sourceEvidence: h.evidence([{ inputSeq: 2, audience: 'members' }])
    });
    expect(denied).toBe(true);
  } finally {
    await h.close();
  }
});

it('refuses dispatch when application read policy is revoked between the source read and the final fence', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    const guard = h.productGuard(() => h.setMode('sessions.read', 'deny'));
    const denied = await guard.denied({
      tenantId: h.owner.tenantId,
      userId: h.owner.userId,
      sourceSessionId: h.session.id,
      sourceEvidence: h.evidence([{ inputSeq: 2, audience: 'members' }])
    });
    expect(denied).toBe(true);
  } finally {
    await h.close();
  }
});

it('enlists the original source snapshot and allows only authorized derivations', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    const guard = h.productGuard();
    const input = {
      tenantId: h.owner.tenantId,
      userId: h.owner.userId,
      sourceSessionId: h.session.id
    } as const;
    // The authorized evaluation returns the original-row predicates it
    // enlisted: the session snapshot and the member's boundary row.
    const guards = await guard.authorize({
      ...input,
      sourceEvidence: h.evidence([{ inputSeq: 2, audience: 'members' }])
    });
    expect(guards).toHaveLength(2);
    expect(guards[0]!.sql).toContain('FROM sessions');
    expect(guards[1]!.sql).toContain('FROM session_memberships');
    // Full-history owner: an early input with member audience is derivable.
    expect(
      await guard.denied({
        ...input,
        sourceEvidence: h.evidence([{ inputSeq: 2, audience: 'members' }])
      })
    ).toBe(false);
    // History floor beyond the consumed input: the derivation itself refuses.
    await h.narrowInitiator(9);
    expect(
      await guard.denied({
        ...input,
        sourceEvidence: h.evidence([{ inputSeq: 2, audience: 'members' }])
      })
    ).toBe(true);
    // Missing provenance under a floor fails closed.
    expect(
      await guard.denied({
        ...input,
        sourceEvidence: h.evidence([{ inputSeq: null, audience: 'members' }])
      })
    ).toBe(true);
    // No evidence at all fails closed.
    expect(await guard.denied({ ...input, sourceEvidence: h.evidence([]) })).toBe(true);
    // A members-ranked position may not derive owner-audience content.
    const removed = await h.store.removeMembership(
      { tenantId: h.owner.tenantId },
      h.session.id,
      'human',
      h.owner.userId,
      new Date()
    );
    expect(removed.outcome).toBe('removed');
    await h.store.addMembership({
      sessionId: h.session.id,
      tenantId: h.owner.tenantId,
      principalType: 'human',
      principalId: h.owner.userId,
      role: 'viewer',
      historyGrant: true,
      now: new Date()
    });
    expect(
      await guard.denied({
        ...input,
        sourceEvidence: h.evidence([{ inputSeq: 2, audience: 'owner' }])
      })
    ).toBe(true);
  } finally {
    await h.close();
  }
});

// ---- Publication after the model await ---------------------------------------
//
// The deterministic transport below is a protocol double: it proves the
// authorization/commit boundaries, NOT real model behavior (AGENTS 2026-10-28).

function titleJob(h: Awaited<ReturnType<typeof composition>>) {
  const guard = h.productGuard();
  const publication = sessionTitlePublicationOf({
    permissions: h.permissions,
    dispatch: guard,
    enlist: (statements, task) => h.database.withCommitGuard(statements, task)
  });
  const seen: {
    sourceSessionId: string;
    sourceEvidence: {
      readonly inputs: readonly SessionTitleSourceFact[];
      readonly output: SessionTitleSourceFact | null;
    };
  }[] = [];
  const generation = new SessionTitleGeneration({
    titles: sessionTitleRenameOf(h.permissions, h.titles),
    store: h.store,
    admission: {
      listInputs: async () => []
    },
    complete: async (input) => {
      seen.push({
        sourceSessionId: input.sourceSessionId,
        sourceEvidence: input.sourceEvidence
      });
      return '模型生成的标题';
    },
    publication
  });
  const run = () =>
    generation.generate({ tenantId: h.owner.tenantId }, h.session.id, {
      runId: `input:${newEntityId()}`,
      status: 'succeeded',
      runRole: 'root',
      output: null,
      sourceInputSeq: 2,
      principalUserId: h.owner.userId,
      modelIdentifier: 'isolated-title-model',
      inputText: '帮我整理季度复盘计划'
    });
  return { generation, run, seen };
}

it('publishes an authorized title through the original rename', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    await h.setMode('sessions.manage', 'allow');
    const job = titleJob(h);
    const result = await job.run();
    expect(result?.outcome).toBe('renamed');
    expect((await h.store.getSession({ tenantId: h.owner.tenantId }, h.session.id))!.title).toBe(
      '模型生成的标题'
    );
    expect(await h.renameEvents()).toEqual([
      expect.objectContaining({ title: '模型生成的标题', source: 'auto' })
    ]);
    // The transport received the actual provenance of the consumed content.
    expect(job.seen[0]!.sourceSessionId).toBe(h.session.id);
    expect(job.seen[0]!.sourceEvidence.inputs).toEqual([{ inputSeq: 2, audience: 'members' }]);
  } finally {
    await h.close();
  }
});

it('refuses publication when the source history is narrowed during the model wait', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    await h.setMode('sessions.manage', 'allow');
    const guard = h.productGuard();
    const generation = new SessionTitleGeneration({
      titles: sessionTitleRenameOf(h.permissions, h.titles),
      store: h.store,
      admission: { listInputs: async () => [] },
      complete: async () => {
        await h.narrowInitiator(9);
        return '模型生成的标题';
      },
      publication: sessionTitlePublicationOf({
        permissions: h.permissions,
        dispatch: guard,
        enlist: (statements, task) => h.database.withCommitGuard(statements, task)
      })
    });
    const result = await generation.generate({ tenantId: h.owner.tenantId }, h.session.id, {
      runId: `input:${newEntityId()}`,
      status: 'succeeded',
      runRole: 'root',
      output: null,
      sourceInputSeq: 2,
      principalUserId: h.owner.userId,
      modelIdentifier: 'isolated-title-model',
      inputText: '帮我整理季度复盘计划'
    });
    expect(result).toBeNull();
    expect((await h.store.getSession({ tenantId: h.owner.tenantId }, h.session.id))!.title).toBe(
      DEFAULT_SESSION_TITLE
    );
    expect(await h.renameEvents()).toEqual([]);
  } finally {
    await h.close();
  }
});

it('refuses publication when sessions.read is revoked during the model wait', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    await h.setMode('sessions.manage', 'allow');
    const guard = h.productGuard();
    const generation = new SessionTitleGeneration({
      titles: sessionTitleRenameOf(h.permissions, h.titles),
      store: h.store,
      admission: { listInputs: async () => [] },
      complete: async () => {
        await h.setMode('sessions.read', 'deny');
        return '模型生成的标题';
      },
      publication: sessionTitlePublicationOf({
        permissions: h.permissions,
        dispatch: guard,
        enlist: (statements, task) => h.database.withCommitGuard(statements, task)
      }),
      onError: (sessionId, error) => {
        throw error;
      }
    });
    const result = await generation.generate({ tenantId: h.owner.tenantId }, h.session.id, {
      runId: `input:${newEntityId()}`,
      status: 'succeeded',
      runRole: 'root',
      output: null,
      sourceInputSeq: 2,
      principalUserId: h.owner.userId,
      modelIdentifier: 'isolated-title-model',
      inputText: '帮我整理季度复盘计划'
    });
    expect(result).toBeNull();
    expect((await h.store.getSession({ tenantId: h.owner.tenantId }, h.session.id))!.title).toBe(
      DEFAULT_SESSION_TITLE
    );
    expect(await h.renameEvents()).toEqual([]);
  } finally {
    await h.close();
  }
});

it('refuses publication when sessions.manage is revoked during the model wait', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    await h.setMode('sessions.manage', 'allow');
    const guard = h.productGuard();
    const generation = new SessionTitleGeneration({
      titles: sessionTitleRenameOf(h.permissions, h.titles),
      store: h.store,
      admission: { listInputs: async () => [] },
      complete: async () => {
        await h.setMode('sessions.manage', 'deny');
        return '模型生成的标题';
      },
      publication: sessionTitlePublicationOf({
        permissions: h.permissions,
        dispatch: guard,
        enlist: (statements, task) => h.database.withCommitGuard(statements, task)
      })
    });
    const result = await generation.generate({ tenantId: h.owner.tenantId }, h.session.id, {
      runId: `input:${newEntityId()}`,
      status: 'succeeded',
      runRole: 'root',
      output: null,
      sourceInputSeq: 2,
      principalUserId: h.owner.userId,
      modelIdentifier: 'isolated-title-model',
      inputText: '帮我整理季度复盘计划'
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'permission_denied' });
    expect((await h.store.getSession({ tenantId: h.owner.tenantId }, h.session.id))!.title).toBe(
      DEFAULT_SESSION_TITLE
    );
    expect(await h.renameEvents()).toEqual([]);
  } finally {
    await h.close();
  }
});

it('refuses publication when the source changes between authorization and the rename commit', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    await h.setMode('sessions.manage', 'allow');
    // Park the original store writer: the membership mutation lands after the
    // publication authorization, before the guarded rename statements run.
    const realRename = h.store.renameSession.bind(h.store);
    let parked = false;
    h.store.renameSession = async (...args: Parameters<typeof realRename>) => {
      if (!parked) {
        parked = true;
        await h.narrowInitiator(9);
      }
      return realRename(...args);
    };
    const job = titleJob(h);
    const result = await job.run();
    expect(result).toBeNull();
    expect((await h.store.getSession({ tenantId: h.owner.tenantId }, h.session.id))!.title).toBe(
      DEFAULT_SESSION_TITLE
    );
    expect(await h.renameEvents()).toEqual([]);
  } finally {
    await h.close();
  }
});

it('keeps a human edit made during the model wait', async () => {
  const h = await composition();
  try {
    await h.setMode('sessions.read', 'allow');
    await h.setMode('sessions.manage', 'allow');
    const guard = h.productGuard();
    const generation = new SessionTitleGeneration({
      titles: sessionTitleRenameOf(h.permissions, h.titles),
      store: h.store,
      admission: { listInputs: async () => [] },
      complete: async () => {
        // The owner renames manually while the model reply is outstanding.
        const manual = await h.titles.rename(
          { tenantId: h.owner.tenantId },
          { type: 'human', id: h.owner.userId },
          h.session.id,
          { title: '人工确定的标题', source: 'manual', eventId: 'manual:1' }
        );
        expect(manual.outcome).toBe('renamed');
        return '模型生成的标题';
      },
      publication: sessionTitlePublicationOf({
        permissions: h.permissions,
        dispatch: guard,
        enlist: (statements, task) => h.database.withCommitGuard(statements, task)
      })
    });
    const result = await generation.generate({ tenantId: h.owner.tenantId }, h.session.id, {
      runId: `input:${newEntityId()}`,
      status: 'succeeded',
      runRole: 'root',
      output: null,
      sourceInputSeq: 2,
      principalUserId: h.owner.userId,
      modelIdentifier: 'isolated-title-model',
      inputText: '帮我整理季度复盘计划'
    });
    expect(result).toMatchObject({ outcome: 'kept', reason: 'chosen_by_person' });
    expect((await h.store.getSession({ tenantId: h.owner.tenantId }, h.session.id))!.title).toBe(
      '人工确定的标题'
    );
    expect(await h.renameEvents()).toEqual([
      expect.objectContaining({ title: '人工确定的标题', source: 'manual' })
    ]);
  } finally {
    await h.close();
  }
});
