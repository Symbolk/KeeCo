import { InMemoryGenuiStore } from '@keeco/genui';
import {
  GenuiSurfaces,
  createGenuiActionHandlers,
  type SessionDocumentChangePort
} from '@keeco/genui';
/**
 * G4 (handoff 2026-10-01 §1.2 / line 375): the production surface action
 * kinds beyond session.input — branch adoption, resource rebind, document
 * change, artifact validation and delivery approval. Each handler must reuse
 * exactly one existing owner (no generic "run any function" entry), stay
 * idempotent per action token, reconcile from the durable fact, and surface
 * concurrency conflicts honestly instead of silently overwriting.
 *
 * WRITTEN, NOT RUN — the unified verification phase (US14) executes these.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  InMemorySessionAdmission,
  InMemorySessionResourceStore,
  InMemorySessionStore,
  SessionDelegation,
  SessionDelivery,
  SessionFork,
  SessionResources,
  SessionService,
  createMemorySessionCore,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';

const TENANT = 'tenant-g4';
const WORKSPACE = 'ws-g4';
const scope = { tenantId: TENANT, workspaceId: WORKSPACE };
const owner: SessionActorRef = {
  type: 'human',
  id: 'u1',
  authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
};

class InlinePort implements SessionExecutionPort {
  private runs = 0;

  async preflight() {
    return { ok: true as const };
  }
  async submitRun() {
    // Unique per submission: the store binds each run id to exactly one
    // session, so a second startSession() must not reuse the id.
    this.runs += 1;
    return { outcome: 'created' as const, runId: `run-g4-${this.runs}` };
  }
  async cancelRun() {
    return true;
  }
}

/** Byte-authority fake: digests are pre-registered per (resource, version). */
function fakeAuthority() {
  const digests = new Map<string, { digest: string; contentLength: number }>();
  return {
    digests,
    authority: {
      describe: async (input: { resourceId: string; versionRef: string }) =>
        digests.get(`${input.resourceId}@${input.versionRef}`) ?? null,
      read: async () => {
        throw new Error('bytes not needed in this suite');
      }
    }
  };
}

/** Document-owner fake mirroring commitBatch semantics: key+digest replay,
 * CAS on the base version, receipt lookup by key alone. */
function fakeDocuments() {
  const head = new Map<string, number>();
  const receipts = new Map<string, { versionRef: string; digest: string }>();
  let commits = 0;
  const port: SessionDocumentChangePort = {
    async commit(input) {
      const documentId = input.resourceId.slice('document:'.length);
      const current = head.get(documentId);
      if (current === undefined) return { outcome: 'not_found' };
      const base = Number.parseInt(input.baseVersionRef.slice(1), 10);
      if (current !== base) return { outcome: 'conflict' };
      const digest = `sha256:${createHash('sha256').update(input.patch).digest('hex')}`;
      const prior = receipts.get(input.idempotencyKey);
      if (prior) {
        return prior.digest === digest
          ? { outcome: 'committed', ...prior }
          : { outcome: 'refused', message: 'document_idempotency_conflict' };
      }
      commits += 1;
      const versionRef = `v${current + 1}`;
      head.set(documentId, current + 1);
      receipts.set(input.idempotencyKey, { versionRef, digest });
      return { outcome: 'committed', versionRef, digest };
    },
    async receipt(input) {
      return receipts.get(input.idempotencyKey) ?? null;
    }
  };
  return { port, head, receipts, commits: () => commits };
}

interface World {
  store: InMemorySessionStore;
  service: SessionService;
  fork: SessionFork;
  resources: SessionResources;
  resourceStore: InMemorySessionResourceStore;
  genuiStore: InMemoryGenuiStore;
  delivery: SessionDelivery;
  documents: ReturnType<typeof fakeDocuments>;
  clock: { now: number };
  surfaces: GenuiSurfaces;
  digests: Map<string, { digest: string; contentLength: number }>;
}

function world(): World {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const service = new SessionService({ store, admission, execution: new InlinePort() });
  const delegations = new SessionDelegation({
    store,
    delegations: store,
    sessions: service,
    execution: new InlinePort()
  });
  const { digests, authority } = fakeAuthority();
  const resourceStore = new InMemorySessionResourceStore();
  const genuiStore = new InMemoryGenuiStore();
  const resources = new SessionResources({ store, resources: resourceStore, authority });
  const fork = new SessionFork({ store });
  const delivery = new SessionDelivery({
    store,
    deliveries: resourceStore,
    authority: { describe: authority.describe, read: authority.read }
  });
  const documents = fakeDocuments();
  const clock = { now: Date.parse('2026-10-01T00:00:00Z') };
  const surfaces = new GenuiSurfaces({
    store,
    surfaces: genuiStore,
    handlers: createGenuiActionHandlers({
      sessions: service,
      questions: delegations,
      workspaceId: WORKSPACE,
      store,
      fork,
      resources,
      delivery: () => delivery,
      documents: documents.port
    }),
    now: () => new Date(clock.now)
  });
  return {
    store,
    service,
    fork,
    resources,
    resourceStore,
    genuiStore,
    delivery,
    documents,
    clock,
    surfaces,
    digests
  };
}

async function startSession(w: World): Promise<string> {
  const credential = await w.service.createDraft(TENANT, owner);
  const started = await w.service.submit(scope, owner, {
    submissionToken: credential.submissionToken,
    text: 'start',
    kind: 'advance'
  });
  if (!started.ok) throw new Error(`submit failed: ${started.code}`);
  return started.sessionId;
}

/** Publish one admitted action and return its token. */
async function admit(
  w: World,
  sessionId: string,
  actionKey: string,
  actor: SessionActorRef = owner
): Promise<{ surfaceId: string; token: string; revision: number }> {
  const published = await w.surfaces.publish(scope, actor, sessionId, {
    rendererKey: 'genui.v1',
    components: [{ component: 'text', text: '请确认' }],
    actions: [{ actionKey, label: '执行', ttlMs: 120_000 }]
  });
  if (published.outcome !== 'published') throw new Error(`publish failed: ${published.code}`);
  const action = published.surface.actions[0]!;
  return {
    surfaceId: published.surface.surfaceId,
    token: action.actionToken,
    revision: published.surface.dataRevision
  };
}

describe('G4 surface actions reuse their owners (WRITTEN, NOT RUN)', () => {
  it('session.branch.adopt records one adoption decision per (source, branch)', async () => {
    const w = world();
    const sessionId = await startSession(w);
    const forked = await w.fork.fork(scope, owner, sessionId, { title: '尝试重写' });
    if (forked.outcome === 'refused') throw new Error(forked.message);
    // ForkResult.fork is a SessionRecord — its identity field is `id`.
    const forkSessionId = forked.fork.id;

    const admitted = await admit(w, sessionId, 'session.branch.adopt');
    const first = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.branch.adopt',
      baseDataRevision: admitted.revision,
      params: { forkSessionId, note: '采纳这一版' }
    });
    expect(first).toMatchObject({
      outcome: 'accepted',
      inputRef: `branch:${forkSessionId}:adopted`
    });

    // Same token replays the recorded outcome; the event log stays at one row.
    const replay = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.branch.adopt',
      baseDataRevision: 1,
      params: { forkSessionId, note: '采纳这一版' }
    });
    expect(replay.outcome).toBe('duplicate');
    // A DIFFERENT token for the same decision converges on the same fact —
    // appendEvents dedupes by source event id.
    const second = await admit(w, sessionId, 'session.branch.adopt');
    const again = await w.surfaces.act(scope, owner, second.surfaceId, {
      actionToken: second.token,
      actionKey: 'session.branch.adopt',
      baseDataRevision: second.revision,
      params: { forkSessionId }
    });
    expect(again.outcome).toBe('accepted');
    const events = (
      await w.store.listEvents({ tenantId: TENANT }, sessionId, { afterSeq: -1, limit: 100 })
    ).events.filter((event) => event.type === 'branch.adopted');
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ forkSessionId, note: '采纳这一版' });
  });

  it('session.branch.adopt refuses viewers and unknown branches through the owner gates', async () => {
    const w = world();
    const sessionId = await startSession(w);
    await w.store.addMembership({
      sessionId,
      tenantId: TENANT,
      principalType: 'human',
      principalId: 'u-viewer',
      role: 'viewer',
      historyGrant: false,
      historyFromInputSeq: 1,
      now: new Date()
    });
    const viewer: SessionActorRef = {
      type: 'human',
      id: 'u-viewer',
      authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
    };
    const forked = await w.fork.fork(scope, owner, sessionId, { title: 'v2' });
    if (forked.outcome === 'refused') throw new Error(forked.message);
    const admitted = await admit(w, sessionId, 'session.branch.adopt');
    const byViewer = await w.surfaces.act(scope, viewer, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.branch.adopt',
      baseDataRevision: admitted.revision,
      params: { forkSessionId: forked.fork.id }
    });
    expect(byViewer.outcome).toBe('rejected');

    const missing = await admit(w, sessionId, 'session.branch.adopt');
    const unknown = await w.surfaces.act(scope, owner, missing.surfaceId, {
      actionToken: missing.token,
      actionKey: 'session.branch.adopt',
      baseDataRevision: missing.revision,
      params: { forkSessionId: 'nope' }
    });
    expect(unknown.outcome).toBe('rejected');
  });

  it('session.resource.rebind moves the fixed version and keeps provenance; replay converges', async () => {
    const w = world();
    const sessionId = await startSession(w);
    w.digests.set('document:d1@v1', { digest: `sha256:${'a'.repeat(64)}`, contentLength: 10 });
    w.digests.set('document:d1@v2', { digest: `sha256:${'b'.repeat(64)}`, contentLength: 12 });
    const linked = await w.resources.link(scope, owner, sessionId, {
      relation: 'working_set',
      resourceId: 'document:d1',
      versionRef: 'v1',
      sourceRef: 'surface-test',
      audience: 'members'
    });
    if (linked.outcome === 'refused') throw new Error(linked.message);

    const admitted = await admit(w, sessionId, 'session.resource.rebind');
    const result = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.resource.rebind',
      baseDataRevision: admitted.revision,
      params: { linkId: linked.link.linkId, resourceId: 'document:d1', versionRef: 'v2' }
    });
    expect(result.outcome).toBe('accepted');
    const links = await w.resources.list(scope, owner, sessionId);
    if (!Array.isArray(links)) throw new Error('list refused');
    const old = links.find((l) => l.linkId === linked.link.linkId)!;
    expect(old.unlinkedAt).not.toBeNull();
    const successor = links.find(
      (l) => l.resourceId === 'document:d1' && l.versionRef === 'v2' && l.unlinkedAt === null
    )!;
    // The successor carries the replaced link's relation and provenance.
    expect(successor.relation).toBe('working_set');
    expect(successor.sourceRef).toBe('surface-test');
    expect(successor.audience).toBe('members');

    // Replay: the recorded outcome returns; the link set is unchanged.
    const replay = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.resource.rebind',
      baseDataRevision: 1,
      params: { linkId: linked.link.linkId, resourceId: 'document:d1', versionRef: 'v2' }
    });
    expect(replay.outcome).toBe('duplicate');
    const active = await w.resources.list(scope, owner, sessionId, { activeOnly: true });
    if (!Array.isArray(active)) throw new Error('list refused');
    expect(active.filter((l) => l.resourceId === 'document:d1')).toHaveLength(1);

    // Unknown link: honest rejection, no partial effect.
    const missing = await admit(w, sessionId, 'session.resource.rebind');
    const unknown = await w.surfaces.act(scope, owner, missing.surfaceId, {
      actionToken: missing.token,
      actionKey: 'session.resource.rebind',
      baseDataRevision: missing.revision,
      params: { linkId: 'nope', resourceId: 'document:d1', versionRef: 'v2' }
    });
    expect(unknown.outcome).toBe('rejected');
  });

  it('session.document.change commits under CAS and surfaces concurrency honestly', async () => {
    const w = world();
    const sessionId = await startSession(w);
    w.documents.head.set('d1', 1);

    const admitted = await admit(w, sessionId, 'session.document.change');
    const first = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.document.change',
      baseDataRevision: admitted.revision,
      params: { resourceId: 'document:d1', baseVersionRef: 'v1', patch: '第二版全文' }
    });
    expect(first).toMatchObject({ outcome: 'accepted', inputRef: 'document:d1@v2' });
    expect(w.documents.commits()).toBe(1);

    // A stale base (someone else committed v2 first) conflicts — the newer
    // version is never silently overwritten.
    const stale = await admit(w, sessionId, 'session.document.change');
    const conflict = await w.surfaces.act(scope, owner, stale.surfaceId, {
      actionToken: stale.token,
      actionKey: 'session.document.change',
      baseDataRevision: stale.revision,
      params: { resourceId: 'document:d1', baseVersionRef: 'v1', patch: '并发的旧基线修改' }
    });
    expect(conflict.outcome).toBe('rejected');
    expect(w.documents.commits()).toBe(1);
    expect(w.documents.head.get('d1')).toBe(2);

    // A lost acknowledgement recovers from the receipt without re-committing.
    const lost = await admit(w, sessionId, 'session.document.change');
    const claimed = await w.genuiStore.claimAction({
      tenantId: TENANT,
      sessionId,
      surfaceId: lost.surfaceId,
      actionToken: lost.token,
      actionKey: 'session.document.change',
      baseDataRevision: lost.revision,
      draftParams: {
        actor: owner,
        params: { resourceId: 'document:d1', baseVersionRef: 'v2', patch: '第三版全文' }
      },
      now: new Date(w.clock.now)
    });
    expect(claimed).toBe('claimed');
    // Effect landed (v3) but the ack was lost — simulate by committing
    // through the port with the SAME idempotency key the handler would use.
    const viaPort = await w.documents.port.commit({
      tenantId: TENANT,
      actor: owner,
      resourceId: 'document:d1',
      baseVersionRef: 'v2',
      patch: '第三版全文',
      idempotencyKey: `surface-action:${lost.token}`
    });
    expect(viaPort.outcome).toBe('committed');
    w.clock.now += 31_000;
    const restarted = new GenuiSurfaces({
      store: w.store,
      surfaces: w.genuiStore,
      handlers: createGenuiActionHandlers({
        sessions: w.service,
        questions: new SessionDelegation({
          store: w.store,
          delegations: w.store,
          sessions: w.service,
          execution: new InlinePort()
        }),
        workspaceId: WORKSPACE,
        store: w.store,
        fork: w.fork,
        resources: w.resources,
        delivery: () => w.delivery,
        documents: w.documents.port
      }),
      now: () => new Date(w.clock.now)
    });
    const recovered = await restarted.recoverPending();
    expect(recovered).toEqual([{ actionToken: lost.token, outcome: 'accepted' }]);
    expect(w.documents.commits()).toBe(2);
    const replayed = await restarted.act(scope, owner, lost.surfaceId, {
      actionToken: lost.token,
      actionKey: 'session.document.change',
      baseDataRevision: lost.revision + 1,
      params: { resourceId: 'document:d1', baseVersionRef: 'v2', patch: '第三版全文' }
    });
    expect(replayed).toMatchObject({ outcome: 'duplicate', inputRef: 'document:d1@v3' });
  });

  it('session.artifact.validate pins dependencies and replays to one fact', async () => {
    const w = world();
    const sessionId = await startSession(w);
    const depDigest = `sha256:${'c'.repeat(64)}`;
    w.digests.set('document:report@v1', { digest: `sha256:${'d'.repeat(64)}`, contentLength: 8 });
    w.digests.set('document:data@v1', { digest: depDigest, contentLength: 6 });
    for (const resourceId of ['document:report', 'document:data']) {
      const linked = await w.resources.link(scope, owner, sessionId, {
        relation: 'working_set',
        resourceId,
        versionRef: 'v1',
        sourceRef: 'surface-test',
        audience: 'members'
      });
      if (linked.outcome === 'refused') throw new Error(linked.message);
    }

    const admitted = await admit(w, sessionId, 'session.artifact.validate');
    const params = {
      resourceId: 'document:report',
      versionRef: 'v1',
      state: 'verified' as const,
      validatedAgainst: [{ toContentRef: 'document:data@v1', digest: depDigest }]
    };
    const result = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.artifact.validate',
      baseDataRevision: admitted.revision,
      params
    });
    expect(result).toMatchObject({
      outcome: 'accepted',
      inputRef: 'validation:document:report:v1'
    });
    expect(
      await w.resources.validation({ tenantId: TENANT }, sessionId, 'document:report', 'v1')
    ).toMatchObject({ state: 'verified' });

    // A second token with the SAME semantic validation converges on one row
    // (deterministic event id), a different state is a new fact.
    const second = await admit(w, sessionId, 'session.artifact.validate');
    const again = await w.surfaces.act(scope, owner, second.surfaceId, {
      actionToken: second.token,
      actionKey: 'session.artifact.validate',
      baseDataRevision: second.revision,
      params
    });
    expect(again.outcome).toBe('accepted');
    const events = (
      await w.store.listEvents({ tenantId: TENANT }, sessionId, { afterSeq: -1, limit: 100 })
    ).events.filter((event) => event.type === 'artifact.validation');
    expect(events).toHaveLength(1);

    // A dependency digest that does not match the authority is refused.
    const bad = await admit(w, sessionId, 'session.artifact.validate');
    const mismatch = await w.surfaces.act(scope, owner, bad.surfaceId, {
      actionToken: bad.token,
      actionKey: 'session.artifact.validate',
      baseDataRevision: bad.revision,
      params: {
        resourceId: 'document:report',
        versionRef: 'v1',
        state: 'verified',
        validatedAgainst: [{ toContentRef: 'document:data@v1', digest: `sha256:${'e'.repeat(64)}` }]
      }
    });
    expect(mismatch.outcome).toBe('rejected');
  });

  it('session.delivery.decide approves through the owner and never crosses sessions', async () => {
    const w = world();
    const sessionId = await startSession(w);
    const otherSessionId = await startSession(w);
    const itemDigest = `sha256:${'f'.repeat(64)}`;
    w.digests.set('document:final@v1', { digest: itemDigest, contentLength: 20 });
    for (const target of [sessionId, otherSessionId]) {
      const linked = await w.resources.link(scope, owner, target, {
        relation: 'artifact_delivery',
        resourceId: 'document:final',
        versionRef: 'v1',
        sourceRef: 'surface-test',
        audience: 'members'
      });
      if (linked.outcome === 'refused') throw new Error(linked.message);
    }
    const drafted = await w.delivery.draft(scope, owner, sessionId, {
      items: [{ resourceId: 'document:final', versionRef: 'v1', digest: itemDigest }],
      targets: [{ targetId: 't-1', kind: 'export', destination: 'exports/q4' }]
    });
    if (drafted.outcome === 'refused') throw new Error(drafted.message);
    const foreign = await w.delivery.draft(scope, owner, otherSessionId, {
      items: [{ resourceId: 'document:final', versionRef: 'v1', digest: itemDigest }],
      targets: [{ targetId: 't-1', kind: 'export', destination: 'exports/q4' }]
    });
    if (foreign.outcome === 'refused') throw new Error(foreign.message);

    // A manifest of ANOTHER session is not decidable from this surface.
    const cross = await admit(w, sessionId, 'session.delivery.decide');
    const refused = await w.surfaces.act(scope, owner, cross.surfaceId, {
      actionToken: cross.token,
      actionKey: 'session.delivery.decide',
      baseDataRevision: cross.revision,
      params: { manifestId: foreign.manifest.manifestId }
    });
    expect(refused.outcome).toBe('rejected');

    const admitted = await admit(w, sessionId, 'session.delivery.decide');
    const approved = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.delivery.decide',
      baseDataRevision: admitted.revision,
      params: { manifestId: drafted.manifest.manifestId }
    });
    expect(approved).toMatchObject({
      outcome: 'accepted',
      inputRef: `delivery:${drafted.manifest.manifestId}:approved`
    });
    const manifest = await w.delivery.get(scope, owner, drafted.manifest.manifestId);
    expect(manifest?.status).toBe('approved');
    expect(manifest?.approvedBy).toBe('human:u1');

    const replay = await w.surfaces.act(scope, owner, admitted.surfaceId, {
      actionToken: admitted.token,
      actionKey: 'session.delivery.decide',
      baseDataRevision: 1,
      params: { manifestId: drafted.manifest.manifestId }
    });
    expect(replay.outcome).toBe('duplicate');
    const events = (
      await w.store.listEvents({ tenantId: TENANT }, sessionId, { afterSeq: -1, limit: 100 })
    ).events.filter(
      (event) =>
        event.type === 'delivery.approved' &&
        (event.payload as { manifestId?: string }).manifestId === drafted.manifest.manifestId
    );
    expect(events).toHaveLength(1);
  });

  it('action kinds without their owner are not admitted at publish time', async () => {
    const w = world();
    const sessionId = await startSession(w);
    // A handler map built without the document owner must refuse to publish
    // an action nobody can execute — the whitelist IS the validation.
    const bare = new GenuiSurfaces({
      store: w.store,
      surfaces: new InMemoryGenuiStore(),
      handlers: createGenuiActionHandlers({
        sessions: w.service,
        questions: new SessionDelegation({
          store: w.store,
          delegations: w.store,
          sessions: w.service,
          execution: new InlinePort()
        }),
        workspaceId: WORKSPACE
      }),
      now: () => new Date(w.clock.now)
    });
    const refused = await bare.publish(scope, owner, sessionId, {
      rendererKey: 'genui.v1',
      components: [{ component: 'text', text: '改文档' }],
      actions: [{ actionKey: 'session.document.change', label: '保存', ttlMs: 60_000 }]
    });
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'refused') expect(refused.code).toBe('invalid_request');
  });
});

it('rejects invalid form answers before claiming an action token and allows corrected retry', async () => {
  const w = world();
  const sessionId = await startSession(w);
  let calls = 0;
  const formSurfaces = new GenuiSurfaces({
    store: w.store,
    surfaces: w.genuiStore,
    handlers: new Map([
      [
        'session.input',
        async () => {
          calls += 1;
          return { inputRef: sessionId };
        }
      ]
    ])
  });
  const published = await formSurfaces.publish(scope, owner, sessionId, {
    rendererKey: 'form.v1',
    components: [
      {
        component: 'form',
        fields: [
          { key: 'text', label: '说明', input: 'textarea', required: true },
          {
            key: 'sections',
            label: '内容',
            input: 'multiselect',
            options: ['进展', '计划'],
            required: true
          }
        ]
      }
    ],
    actions: [{ actionKey: 'session.input', label: '提交', ttlMs: 120_000 }]
  });
  if (published.outcome !== 'published') throw new Error(published.code);
  const view = published.surface;
  const request = {
    actionKey: 'session.input',
    actionToken: view.actions[0]!.actionToken,
    baseDataRevision: view.dataRevision
  };
  for (const params of [
    { text: ' ', sections: [] },
    { text: '说明', sections: ['伪造选项'] }
  ]) {
    expect(
      (await formSurfaces.act(scope, owner, view.surfaceId, { ...request, params })).outcome
    ).toBe('rejected');
    expect(await w.genuiStore.getActionIntent(scope, request.actionToken)).toBeNull();
    expect(calls).toBe(0);
  }
  expect(
    (
      await formSurfaces.act(scope, owner, view.surfaceId, {
        ...request,
        params: { text: '说明\n第二行', sections: ['进展'] }
      })
    ).outcome
  ).toBe('accepted');
});
